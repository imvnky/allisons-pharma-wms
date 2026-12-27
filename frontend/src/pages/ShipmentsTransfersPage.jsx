import React, { useState, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { useDialog } from "../context/DialogContext";
import { apiRequest } from "../services/api";
import { exportToXlsx, XLSX_STYLE } from "../utils/exportUtils";
import { downloadTransferNotePdf } from "../utils/transferNotePdf";
import ProductSearchSelect from "../components/ProductSearchSelect";
import PortalSelect from "../components/PortalSelect";
import ProductFormModal from "../components/ProductFormModal";
import FefoExpiryBadges, { formatShortDate, formatExpiryMonthYear, MonthYearInput } from "../components/FefoExpiryBadges";
import {
  Ship,
  ArrowLeftRight,
  Plus,
  Truck,
  Calendar,
  Check,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  X,
  Package,
  ArrowRight,
  ArrowLeft,
  Printer,
  FileSpreadsheet,
  Trash2,
  Plane,
  Edit2,
  Download,
  Gift,
  ShieldAlert,
  Lock
} from "lucide-react";

let _lineUidSeq = 0;
const nextLineUid = () => `ln-${++_lineUidSeq}`;

const createEmptyArrivalLine = () => ({
  uid: nextLineUid(),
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
  surplus_units: 0,
  batch_number: "",
  expiry_date: "",
  remarks: ""
});

const createEmptyTransferLine = () => ({
  uid: nextLineUid(),
  product_id: "",
  product_name: "",
  sku: "",
  product_packaging: "",
  carton_packing: "",
  cartons_dispatched: 1,
  dispatched_qty: 0
});

const formatFreightMode = (freightType, arrivalType) => {
  const f = String(freightType || "").toUpperCase();
  const a = String(arrivalType || "").toUpperCase();
  if (f === "AIRLOT" || a === "AIR_FREIGHT") return "Air";
  return "SEA";
};

const createEmptyGiftLine = () => ({
  mode: "custom", // 'catalog' | 'custom'
  product_id: "",
  custom_item_name: "",
  cartons_dispatched: 1
});

export default function ShipmentsTransfersPage() {
  const { user, activeWarehouse } = useAuth();
  const { language, t } = useLanguage();
  const { toast, showConfirm } = useDialog();
  const isPt = language === "pt";
  const isSuperAdmin = user?.role?.code === "SUPER_ADMIN";
  const isAllScope = activeWarehouse?.id === "ALL";
  const scopedFormWhId =
    activeWarehouse?.id && activeWarehouse.id !== "ALL"
      ? activeWarehouse.id
      : user?.warehouse?.id || 1;
  const scopedFormWhName =
    activeWarehouse?.id && activeWarehouse.id !== "ALL"
      ? activeWarehouse.name
      : user?.warehouse?.name || "Mulemba Warehouse (Luanda North)";

  const [tab, setTab] = useState("arrivals"); // 'arrivals' | 'transfers'
  const [transferDirFilter, setTransferDirFilter] = useState("all"); // 'all' | 'outgoing' | 'incoming'
  const [viewMode, setViewMode] = useState("hub"); // 'hub' | 'add-arrival' | 'edit-arrival' | 'create-transfer'
  const [arrivals, setArrivals] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [monthFilter, setMonthFilter] = useState("all"); // 'all' | 'YYYY-MM'
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth < 768 : false
  );

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const onChange = (e) => setIsMobile(e.matches);
    setIsMobile(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // Modals
  const [viewTransferModal, setViewTransferModal] = useState(null);
  const [reviewTransferModal, setReviewTransferModal] = useState(null);
  const [verifyItemInputs, setVerifyItemInputs] = useState({});
  const [verifyNotes, setVerifyNotes] = useState("");
  const [approvingTransfer, setApprovingTransfer] = useState(false);
  const [viewArrivalModal, setViewArrivalModal] = useState(null);
  const [showQuickAddModal, setShowQuickAddModal] = useState(false);

  // Edit / Soft-Delete Arrival Governance State (SUPER_ADMIN only)
  const [editingArrival, setEditingArrival] = useState(null);
  const [editReason, setEditReason] = useState("");
  const [editImpact, setEditImpact] = useState(null);
  const [confirmFinalizedOverride, setConfirmFinalizedOverride] = useState(false);
  const [savingArrival, setSavingArrival] = useState(false);

  const [deleteArrivalModal, setDeleteArrivalModal] = useState(null);
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteImpact, setDeleteImpact] = useState(null);
  const [deletingArrival, setDeletingArrival] = useState(false);

  // --- Arrival Form State (Full-Page Add / Edit View) ---
  const [shipmentNumber, setShipmentNumber] = useState("");
  const [arrivalDate, setArrivalDate] = useState(new Date().toISOString().split("T")[0]);
  const [lotSize, setLotSize] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [freightType, setFreightType] = useState("CONTAINER"); // 'CONTAINER' or 'AIRLOT'
  const [containerOrAirlotNo, setContainerOrAirlotNo] = useState("");
  const [trackingBL, setTrackingBL] = useState("");
  const [supplierName, setSupplierName] = useState("");
  const [arrivalLines, setArrivalLines] = useState([createEmptyArrivalLine()]);

  // --- Transfer Form State (Full-Page Create / Edit View) ---
  const [editingTransfer, setEditingTransfer] = useState(null);
  const [destWarehouseId, setDestWarehouseId] = useState(2);
  const [transferNumber, setTransferNumber] = useState("");
  const [transferDate, setTransferDate] = useState(new Date().toISOString().split("T")[0]);
  const [transferLotSize, setTransferLotSize] = useState("");
  const [driverName, setDriverName] = useState("");
  const [vehiclePlate, setVehiclePlate] = useState("");
  const [transferNotes, setTransferNotes] = useState("");
  const [transferLines, setTransferLines] = useState([createEmptyTransferLine()]);
  const [giftLines, setGiftLines] = useState([]);
  const [warehouseLots, setWarehouseLots] = useState({});

  const [warehouseOptions, setWarehouseOptions] = useState([
    { id: 1, code: "MULEMBA", name: "Mulemba Warehouse (Luanda North)", city: "Luanda" },
    { id: 2, code: "PALANCA", name: "Palanca Warehouse (Luanda South)", city: "Luanda" },
    { id: 3, code: "LOBITO", name: "Lobito Warehouse (Benguela)", city: "Lobito" },
  ]);

  useEffect(() => {
    loadData();
    setTransferDirFilter("all");

    apiRequest("/admin/warehouses")
      .then((whs) => {
        if (whs && whs.length > 0) {
          setWarehouseOptions(whs);
          const other = whs.find((w) => w.id !== scopedFormWhId);
          if (other) setDestWarehouseId(other.id);
        }
      })
      .catch(console.warn);

    loadActiveProducts();
  }, [activeWarehouse?.id, tab]);

  useEffect(() => {
    if (viewMode === "create-transfer" || viewMode === "edit-transfer") {
      const srcWhId =
        viewMode === "edit-transfer" && editingTransfer?.from_warehouse_id
          ? editingTransfer.from_warehouse_id
          : scopedFormWhId || warehouseOptions[0]?.id || 1;
      const exclQs =
        viewMode === "edit-transfer" && editingTransfer?.id
          ? `&exclude_transfer_id=${editingTransfer.id}`
          : "";
      apiRequest(`/shipments/warehouse-lots?warehouse_id=${srcWhId}${exclQs}`)
        .then((res) => setWarehouseLots(res?.lots_by_product || {}))
        .catch(() => setWarehouseLots({}));
    }
  }, [viewMode, scopedFormWhId, editingTransfer?.from_warehouse_id, editingTransfer?.id]);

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

  function computeLocalFallbackTransferNumber(dateStr) {
    const yy = (dateStr || new Date().toISOString().split("T")[0]).slice(2, 4);
    const suffix = `/${yy}`;
    let maxSeq = 0;
    for (const tr of transfers) {
      const tNum = tr.transfer_number || "";
      if (tNum.endsWith(suffix)) {
        const prefix = parseInt(tNum.split("/")[0], 10);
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

  async function fetchNextTransferNumber(dateStr) {
    const fallback = computeLocalFallbackTransferNumber(dateStr);
    setTransferNumber(fallback);
    try {
      const query = dateStr ? `?transfer_date=${encodeURIComponent(dateStr)}` : "";
      const res = await apiRequest(`/shipments/transfers/next-number${query}`);
      if (res?.transfer_number) {
        setTransferNumber(res.transfer_number);
      }
    } catch (err) {
      console.warn("Could not fetch next transfer number, using local fallback:", err);
    }
  }

  function openAddArrivalPage() {
    const todayStr = new Date().toISOString().split("T")[0];
    setEditingArrival(null);
    setEditReason("");
    setEditImpact(null);
    setConfirmFinalizedOverride(false);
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

  async function openEditArrivalPage(arr) {
    if (!isSuperAdmin || arr.is_deleted) return;
    setEditingArrival(arr);
    setEditReason("");
    setEditImpact(null);
    setConfirmFinalizedOverride(false);
    setShipmentNumber(arr.shipment_number || arr.arrival_number || "");
    setArrivalDate(arr.received_date || new Date().toISOString().split("T")[0]);
    setLotSize(arr.lot_size && arr.lot_size !== "N/A" ? arr.lot_size : "");
    setInvoiceNumber(arr.invoice_number && arr.invoice_number !== "INV-N/A" ? arr.invoice_number : "");
    setFreightType(arr.freight_type || "CONTAINER");
    setContainerOrAirlotNo(arr.container_number && arr.container_number !== "N/A" ? arr.container_number : "");
    setTrackingBL(arr.tracking_bl_number && arr.tracking_bl_number !== "N/A" ? arr.tracking_bl_number : "");
    setSupplierName(arr.supplier_name && arr.supplier_name !== "N/A" ? arr.supplier_name : "");

    const catalogList = products.length > 0 ? products : await loadActiveProducts();
    const mappedLines = (arr.items || []).map((it) => {
      const prod = catalogList.find((p) => p.id === it.product_id);
      const pkg = parseInt(it.packaging, 10) || parseInt(prod?.units_per_carton, 10) || 1;
      const totCtns = parseInt(it.total_cartons, 10) || 0;
      const recCtns = parseInt(it.cartons_received, 10) || 0;
      const totUnits = totCtns * pkg;
      const recUnits = recCtns * pkg;
      return {
        uid: nextLineUid(),
        product_id: it.product_id,
        product_name: it.product_name || prod?.name || "",
        sku: it.sku || prod?.sku || "",
        product_type: prod?.product_type || it.product_type || "Medicines",
        product_packaging: prod?.product_packaging || it.product_packaging || "",
        unit_of_measure: prod?.unit_of_measure || it.unit_of_measure || "",
        packaging: pkg,
        total_cartons: totCtns,
        total_units: totUnits,
        cartons_received: recCtns,
        units_received: recUnits,
        shortage_units: Math.max(0, totUnits - recUnits),
        surplus_units: Math.max(0, recUnits - totUnits),
        batch_number: it.batch_number || "",
        expiry_date: it.expiry_date || "",
        remarks: it.remarks || ""
      };
    });
    setArrivalLines(mappedLines.length > 0 ? mappedLines : [createEmptyArrivalLine()]);
    setViewMode("edit-arrival");

    try {
      const impact = await apiRequest(`/shipments/arrivals/${arr.id}/impact-check`);
      setEditImpact(impact);
    } catch (err) {
      console.warn("Could not fetch edit impact check:", err);
    }
  }

  async function openDeleteArrivalModal(arr) {
    if (!isSuperAdmin || arr.is_deleted) return;
    setDeleteArrivalModal(arr);
    setDeleteReason("");
    setDeleteImpact(null);
    setConfirmFinalizedOverride(false);
    try {
      const impact = await apiRequest(`/shipments/arrivals/${arr.id}/impact-check`);
      setDeleteImpact(impact);
    } catch (err) {
      console.warn("Could not fetch delete impact check:", err);
    }
  }

  function getFefoSplitPreview(productId, requestedCartons, packing = 1) {
    const pid = parseInt(productId, 10);
    const lots = pid ? warehouseLots[pid] || warehouseLots[String(pid)] || [] : [];
    const pkg = Math.max(1, parseInt(packing, 10) || 1);
    const reqCtns = Math.max(0, parseInt(requestedCartons, 10) || 0);
    let remUnits = reqCtns * pkg;
    const splits = [];
    for (const lt of lots) {
      if (remUnits <= 0) break;
      const avail = Math.max(0, parseInt(lt.remaining_units, 10) || 0);
      if (avail <= 0) continue;
      const takeUnits = Math.min(avail, remUnits);
      const takeCtns = Math.max(1, Math.round(takeUnits / pkg));
      splits.push({
        batch_number: lt.batch_number || "",
        expiry_date: lt.expiry_date || null,
        units: takeUnits,
        cartons: takeCtns,
      });
      remUnits -= takeUnits;
    }
    return {
      lots,
      splits,
      unallocatedUnits: remUnits,
    };
  }

  function openCreateTransferPage() {
    const todayStr = new Date().toISOString().split("T")[0];
    setEditingTransfer(null);
    setTransferDate(todayStr);
    setTransferLotSize("");
    setDriverName("");
    setVehiclePlate("");
    setTransferNotes("");
    setTransferLines([createEmptyTransferLine()]);
    setGiftLines([]);
    const srcWhId = scopedFormWhId || warehouseOptions[0]?.id || 1;
    const other = warehouseOptions.find((w) => w.id !== srcWhId);
    if (other) setDestWarehouseId(other.id);
    setViewMode("create-transfer");
    fetchNextTransferNumber(todayStr);
    loadActiveProducts();
    apiRequest(`/shipments/warehouse-lots?warehouse_id=${srcWhId}`)
      .then((res) => setWarehouseLots(res?.lots_by_product || {}))
      .catch(() => setWarehouseLots({}));
  }

  async function openEditTransferPage(trf) {
    if (!trf || trf.status !== "IN_TRANSIT") return;
    const userWhId = user?.warehouse?.id ?? user?.warehouse_id;
    const canEdit =
      isSuperAdmin ||
      (user?.role?.code === "SUPERVISOR" && trf.from_warehouse_id === userWhId);
    if (!canEdit) return;

    setEditingTransfer(trf);
    setTransferNumber(trf.transfer_number || "");
    setTransferDate(trf.transfer_date || new Date().toISOString().split("T")[0]);
    setDestWarehouseId(trf.to_warehouse_id);
    setTransferLotSize(trf.lot_size || "");
    setDriverName(trf.driver_name || "");
    setVehiclePlate(trf.vehicle_plate || "");
    setTransferNotes(trf.notes || "");

    const catalogList = products.length > 0 ? products : await loadActiveProducts();

    // Regroup FEFO-split lines back by product_id cleanly
    const groupedMeds = new Map();
    for (const it of trf.items || []) {
      const pid = it.product_id;
      if (!pid) continue;
      const prod = catalogList.find((p) => p.id === pid);
      const packing = parseInt(it.carton_packing, 10) || parseInt(prod?.units_per_carton, 10) || 1;
      const ctns = parseInt(it.cartons_dispatched, 10) || 0;
      const units = parseInt(it.dispatched_qty, 10) || ctns * packing;
      if (groupedMeds.has(pid)) {
        const prev = groupedMeds.get(pid);
        prev.cartons_dispatched += ctns;
        prev.dispatched_qty += units;
      } else {
        groupedMeds.set(pid, {
          uid: nextLineUid(),
          product_id: pid,
          product_name: it.product_name || prod?.name || "",
          sku: it.sku || prod?.sku || "",
          product_packaging: prod?.product_packaging || "",
          carton_packing: packing,
          cartons_dispatched: ctns,
          dispatched_qty: units,
        });
      }
    }
    const medLines = Array.from(groupedMeds.values());
    setTransferLines(medLines.length > 0 ? medLines : [createEmptyTransferLine()]);

    const mappedGifts = (trf.gift_items || []).map((g) => ({
      mode: g.product_id ? "catalog" : "custom",
      product_id: g.product_id || "",
      custom_item_name: g.custom_item_name || g.product_name || "",
      cartons_dispatched: parseInt(g.cartons_dispatched, 10) || 1,
    }));
    setGiftLines(mappedGifts);

    setViewMode("edit-transfer");
    apiRequest(`/shipments/warehouse-lots?warehouse_id=${trf.from_warehouse_id}&exclude_transfer_id=${trf.id}`)
      .then((res) => setWarehouseLots(res?.lots_by_product || {}))
      .catch(() => setWarehouseLots({}));
  }

  async function loadData() {
    setLoading(true);
    try {
      const whQs = activeWarehouse?.id ? `?warehouse_id=${activeWarehouse.id}` : "";
      const [arr, trf] = await Promise.all([
        apiRequest(`/shipments/arrivals${whQs}`),
        apiRequest(`/shipments/transfers${whQs}`)
      ]);
      setArrivals(arr || []);
      setTransfers(trf || []);
    } catch (err) {
      console.error("Failed to load shipments & transfers:", err);
    } finally {
      setLoading(false);
    }
  }

  // Monthly Filter Derivations (Chronological ascending kept from backend)
  const availableMonths = useMemo(() => {
    const set = new Set();
    arrivals.forEach((a) => {
      if (a.received_date && a.received_date.length >= 7) {
        set.add(a.received_date.slice(0, 7));
      }
    });
    transfers.forEach((tr) => {
      if (tr.transfer_date && tr.transfer_date.length >= 7) {
        set.add(tr.transfer_date.slice(0, 7));
      }
    });
    return Array.from(set).sort().reverse();
  }, [arrivals, transfers]);

  const filteredArrivals = useMemo(() => {
    if (monthFilter === "all") return arrivals;
    return arrivals.filter((a) => (a.received_date || "").startsWith(monthFilter));
  }, [arrivals, monthFilter]);

  const activeFilteredArrivals = useMemo(
    () => filteredArrivals.filter((a) => !a.is_deleted),
    [filteredArrivals]
  );

  const monthFilteredTransfers = useMemo(() => {
    return monthFilter === "all"
      ? transfers
      : transfers.filter((tr) => (tr.transfer_date || "").startsWith(monthFilter));
  }, [transfers, monthFilter]);

  const filteredTransfers = useMemo(() => {
    if (transferDirFilter === "all") return monthFilteredTransfers;
    if (isAllScope) {
      if (transferDirFilter === "incoming") {
        return monthFilteredTransfers.filter((tr) => tr.status === "APPROVED");
      }
      return monthFilteredTransfers.filter((tr) => tr.status === "IN_TRANSIT");
    }
    if (transferDirFilter === "incoming") return monthFilteredTransfers.filter((tr) => Boolean(tr.is_incoming));
    return monthFilteredTransfers.filter((tr) => !tr.is_incoming);
  }, [monthFilteredTransfers, isAllScope, transferDirFilter]);

  const monthTransfersCount = useMemo(() => {
    const base = monthFilteredTransfers;
    if (isAllScope) {
      return {
        all: base.length,
        outgoing: base.filter((tr) => tr.status === "IN_TRANSIT").length,
        incoming: base.filter((tr) => tr.status === "APPROVED").length,
        incomingPending: 0,
      };
    }
    return {
      all: base.length,
      outgoing: base.filter((tr) => !tr.is_incoming).length,
      incoming: base.filter((tr) => Boolean(tr.is_incoming)).length,
      incomingPending: base.filter((tr) => Boolean(tr.is_incoming) && tr.status === "IN_TRANSIT").length,
    };
  }, [monthFilteredTransfers, isAllScope]);

  const promotionalProducts = useMemo(
    () => products.filter((p) => (p.product_type || "") === "Promotional Articles"),
    [products]
  );

  // --- Dynamic Transfer Line Items Handlers (prepend new lines at top so search bar is immediately accessible) ---
  function addTransferLine() {
    setTransferLines((prev) => [createEmptyTransferLine(), ...prev]);
  }

  function handleSelectTransferProduct(index, prod) {
    const updated = [...transferLines];
    const rowUid = updated[index]?.uid || nextLineUid();
    if (!prod) {
      updated[index] = { ...createEmptyTransferLine(), uid: rowUid };
    } else {
      const packing = parseInt(prod.units_per_carton, 10) || 1;
      const cartons = parseInt(updated[index].cartons_dispatched, 10) || 0;
      updated[index] = {
        ...updated[index],
        uid: rowUid,
        product_id: prod.id,
        product_name: prod.name,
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

  // --- Gift / Promotional & Substitution Article Handlers ---
  function addGiftLine() {
    setGiftLines([...giftLines, createEmptyGiftLine()]);
  }

  function updateGiftLine(index, field, value) {
    const updated = [...giftLines];
    const row = { ...updated[index], [field]: value };
    if (field === "mode") {
      row.product_id = "";
      row.custom_item_name = "";
    }
    updated[index] = row;
    setGiftLines(updated);
  }

  function handleSelectGiftCatalogProduct(index, prod) {
    const updated = [...giftLines];
    updated[index] = {
      ...updated[index],
      product_id: prod ? prod.id : "",
      custom_item_name: prod ? prod.name : ""
    };
    setGiftLines(updated);
  }

  function removeGiftLine(index) {
    setGiftLines(giftLines.filter((_, i) => i !== index));
  }

  // --- Dynamic Arrival Line Items Handlers (prepend new lines at top so search bar is immediately accessible) ---
  function addArrivalLine() {
    setArrivalLines((prev) => [createEmptyArrivalLine(), ...prev]);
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
      surplus_units: Math.max(0, unitsRec - totalUnits),
      batch_number: isPromo ? "" : (existingRow.batch_number || ""),
      expiry_date: isPromo ? "" : (existingRow.expiry_date || ""),
      remarks: existingRow.remarks || ""
    };
  }

  function handleSelectArrivalProduct(index, prod) {
    const updated = [...arrivalLines];
    const rowUid = updated[index]?.uid || nextLineUid();
    if (!prod) {
      updated[index] = { ...createEmptyArrivalLine(), uid: rowUid };
    } else {
      updated[index] = buildLineFromProduct(prod, { ...updated[index], uid: rowUid });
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
    row.surplus_units = Math.max(0, row.units_received - row.total_units);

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
  const totalSurplusUnits = arrivalLines.reduce((s, r) => s + (parseInt(r.surplus_units, 10) || 0), 0);
  const netArrivalVariance = totalReceivedUnits - totalManifestUnits;

  // Transfer Live Totals (Medicines + Gift Articles)
  const totalMedicineCartons = transferLines.reduce(
    (s, r) => s + (r.product_id ? (parseInt(r.cartons_dispatched, 10) || 0) : 0),
    0
  );
  const totalGiftCartons = giftLines.reduce(
    (s, r) =>
      s +
      ((r.product_id || (r.custom_item_name && r.custom_item_name.trim()))
        ? (parseInt(r.cartons_dispatched, 10) || 0)
        : 0),
    0
  );
  const totalTransferCartons = totalMedicineCartons + totalGiftCartons;
  const totalTransferUnits = transferLines.reduce((s, r) => s + (parseInt(r.dispatched_qty, 10) || 0), 0);

  // --- Submissions ---
  async function handleSubmitArrival(e) {
    e.preventDefault();
    const isEditMode = viewMode === "edit-arrival" && editingArrival;

    if (
      !shipmentNumber.trim() ||
      !arrivalDate.trim() ||
      !lotSize.trim() ||
      !invoiceNumber.trim() ||
      !containerOrAirlotNo.trim() ||
      !trackingBL.trim()
    ) {
      toast.error(t("shipments.validationAllRequired", "Please fill in all mandatory shipment header fields marked with *."));
      return;
    }

    if (isEditMode && editReason.trim().length < 3) {
      toast.error(t("shipments.audit.reasonRequired", "Please provide a clear Audit Reason (at least 3 characters)."));
      return;
    }

    const validLines = arrivalLines.filter((l) => l.product_id);
    if (validLines.length === 0) {
      toast.error(t("shipments.validationSelectProduct", "Please search and select at least one product."));
      return;
    }

    for (let i = 0; i < validLines.length; i++) {
      const line = validLines[i];
      const totCtns = parseInt(line.total_cartons, 10) || 0;
      const recCtns = parseInt(line.cartons_received, 10) || 0;
      if (totCtns <= 0 && recCtns <= 0) {
        toast.error(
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
          toast.error(
            t(
              "shipments.validationBatchRequired",
              `Row ${i + 1}: Batch number is mandatory for medicines.`,
              { row: i + 1 }
            )
          );
          return;
        }
        if (!line.expiry_date) {
          toast.error(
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

    const basePayload = {
      warehouse_id: editingArrival?.warehouse_id || scopedFormWhId,
      shipment_number: shipmentNumber.trim(),
      arrival_date: arrivalDate,
      lot_size: lotSize.trim(),
      invoice_number: invoiceNumber.trim(),
      freight_type: freightType,
      container_number: containerOrAirlotNo.trim(),
      tracking_bl_number: trackingBL.trim(),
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

    setSavingArrival(true);
    try {
      if (isEditMode) {
        const editPayload = {
          ...basePayload,
          edit_reason: editReason.trim(),
          confirm_finalized_override: confirmFinalizedOverride
        };
        try {
          await apiRequest(`/shipments/arrivals/${editingArrival.id}`, "PUT", editPayload);
        } catch (err) {
          if (err.status === 409 && err.code === "FINALIZED_OVERRIDE_REQUIRED") {
            const proceed = await showConfirm({
              title: isPt ? "Substituição de Sessão Finalizada" : "Finalized Session Override",
              message: `${err.message}\n\n${t(
                "shipments.audit.confirmFinalizedPrompt",
                "Do you want to proceed with Super-Admin Finalized Override and recalculate Daily Book Stock?"
              )}`,
              tone: "warning",
              confirmLabel: isPt ? "Prosseguir" : "Proceed Override",
            });
            if (!proceed) {
              setSavingArrival(false);
              return;
            }
            await apiRequest(`/shipments/arrivals/${editingArrival.id}`, "PUT", {
              ...editPayload,
              confirm_finalized_override: true
            });
          } else {
            throw err;
          }
        }
        toast.success(
          t(
            "shipments.audit.editSuccess",
            `Shipment Arrival [${shipmentNumber}] updated cleanly with forensic audit trail.`
          )
        );
      } else {
        const res = await apiRequest("/shipments/arrivals", "POST", basePayload);
        toast.success(
          t(
            "shipments.arrivalLoggedSuccess",
            `Shipment Arrival [${res.shipment_number || shipmentNumber}] logged into warehouse stock!`
          )
        );
      }
      setEditingArrival(null);
      setViewMode("hub");
      await loadData();
    } catch (err) {
      toast.error((isEditMode ? "Error updating arrival: " : "Error adding arrival: ") + err.message);
    } finally {
      setSavingArrival(false);
    }
  }

  async function handleConfirmDeleteArrival(e) {
    e.preventDefault();
    if (!deleteArrivalModal) return;
    if (deleteReason.trim().length < 3) {
      toast.error(t("shipments.audit.deleteReasonRequired", "Please enter a clear Deletion Reason (at least 3 characters)."));
      return;
    }

    setDeletingArrival(true);
    try {
      const payload = {
        delete_reason: deleteReason.trim(),
        confirm_finalized_override: confirmFinalizedOverride
      };
      try {
        await apiRequest(`/shipments/arrivals/${deleteArrivalModal.id}`, "DELETE", payload);
      } catch (err) {
        if (err.status === 409 && err.code === "FINALIZED_OVERRIDE_REQUIRED") {
          const proceed = await showConfirm({
            title: isPt ? "Substituição de Sessão Finalizada" : "Finalized Session Override",
            message: `${err.message}\n\n${t(
              "shipments.audit.confirmFinalizedPrompt",
              "Do you want to proceed with Super-Admin Finalized Override and recalculate Daily Book Stock?"
            )}`,
            tone: "danger",
            confirmLabel: isPt ? "Prosseguir" : "Proceed Override",
          });
          if (!proceed) {
            setDeletingArrival(false);
            return;
          }
          await apiRequest(`/shipments/arrivals/${deleteArrivalModal.id}`, "DELETE", {
            ...payload,
            confirm_finalized_override: true
          });
        } else {
          throw err;
        }
      }
      setDeleteArrivalModal(null);
      toast.success(isPt ? "Chegada revertida com registo de auditoria." : "Shipment arrival reversed cleanly.");
      await loadData();
    } catch (err) {
      toast.error((isPt ? "Erro ao eliminar chegada: " : "Error deleting arrival: ") + err.message);
    } finally {
      setDeletingArrival(false);
    }
  }

  async function handleCreateTransfer(e) {
    e.preventDefault();
    if (
      !destWarehouseId ||
      !transferDate.trim() ||
      !transferLotSize.trim() ||
      !driverName.trim() ||
      !vehiclePlate.trim()
    ) {
      toast.error(t("shipments.validationAllRequired", "Please fill in all mandatory fields marked with *."));
      return;
    }

    const validMedicines = transferLines.filter(
      (l) => l.product_id && (parseInt(l.cartons_dispatched, 10) || 0) > 0
    );
    const validGifts = giftLines.filter(
      (g) =>
        (g.product_id || (g.custom_item_name && g.custom_item_name.trim())) &&
        (parseInt(g.cartons_dispatched, 10) || 0) > 0
    );

    if (validMedicines.length === 0 && validGifts.length === 0) {
      toast.error(t("shipments.validationSelectProduct", "Please search and select at least one product."));
      return;
    }

    try {
      const itemsPayload = [
        ...validMedicines.map((line) => ({
          product_id: parseInt(line.product_id, 10),
          item_category: "MEDICINE",
          custom_item_name: null,
          carton_packing: parseInt(line.carton_packing, 10) || 1,
          cartons_dispatched: parseInt(line.cartons_dispatched, 10) || 0,
          dispatched_qty: parseInt(line.dispatched_qty, 10) || 0,
          batch_number: "BAT-TRF"
        })),
        ...validGifts.map((g) => {
          const catalogProd = g.product_id
            ? products.find((p) => p.id === parseInt(g.product_id, 10))
            : null;
          const giftName = (g.custom_item_name || catalogProd?.name || "").trim();
          const ctn = parseInt(g.cartons_dispatched, 10) || 1;
          return {
            product_id: g.product_id ? parseInt(g.product_id, 10) : null,
            item_category: "GIFT_ARTICLE",
            custom_item_name: giftName,
            carton_packing: catalogProd?.units_per_carton || 1,
            cartons_dispatched: ctn,
            dispatched_qty: ctn,
            batch_number: "PROMO"
          };
        })
      ];

      const isEditTransfer = viewMode === "edit-transfer" && Boolean(editingTransfer);
      const payload = {
        ...(isEditTransfer ? {} : { warehouse_id: scopedFormWhId, transfer_number: transferNumber.trim() }),
        to_warehouse_id: parseInt(destWarehouseId, 10),
        transfer_date: transferDate,
        lot_size: transferLotSize.trim(),
        driver_name: driverName.trim(),
        vehicle_plate: vehiclePlate.trim(),
        notes: transferNotes,
        items: itemsPayload
      };

      const res = isEditTransfer
        ? await apiRequest(`/shipments/transfers/${editingTransfer.id}`, "PUT", payload)
        : await apiRequest("/shipments/transfers", "POST", payload);

      setEditingTransfer(null);
      setViewMode("hub");
      setTab("transfers");
      await loadData();

      if (isEditTransfer) {
        toast.success(
          res.message ||
            (isPt
              ? `Transferência ${res.transfer_number || transferNumber} atualizada com sucesso!`
              : `Transfer ${res.transfer_number || transferNumber} updated successfully!`)
        );
        if (res.transfer) setViewTransferModal(res.transfer);
        return;
      }

      const destWh = warehouseOptions.find((w) => w.id === parseInt(destWarehouseId, 10));
      const newlyCreated = {
        id: res.transfer_id || res.id,
        transfer_number: res.transfer_number || transferNumber,
        transfer_date: transferDate,
        lot_size: transferLotSize.trim(),
        status: "IN_TRANSIT",
        from_warehouse_name: scopedFormWhName,
        to_warehouse_name: destWh?.name || "Lobito Warehouse (Benguela)",
        driver_name: driverName.trim(),
        vehicle_plate: vehiclePlate.trim(),
        notes: transferNotes,
        medicine_cartons: totalMedicineCartons,
        gift_cartons: totalGiftCartons,
        total_cartons: totalTransferCartons,
        total_units: totalTransferUnits,
        items: validMedicines.map((line) => {
          const prod = products.find((p) => p.id === parseInt(line.product_id, 10));
          return {
            product_id: line.product_id,
            item_category: "MEDICINE",
            product_name: prod?.name || "Pharmaceutical Item",
            sku: prod?.sku || "MED-SKU",
            carton_packing: line.carton_packing,
            cartons_dispatched: line.cartons_dispatched,
            dispatched_qty: line.dispatched_qty
          };
        }),
        gift_items: validGifts.map((g) => {
          const prod = g.product_id ? products.find((p) => p.id === parseInt(g.product_id, 10)) : null;
          return {
            product_id: g.product_id || null,
            item_category: "GIFT_ARTICLE",
            product_name: g.custom_item_name || prod?.name || "Promotional Article",
            custom_item_name: g.custom_item_name || prod?.name || "Promotional Article",
            sku: prod?.sku || "GIFT",
            carton_packing: prod?.units_per_carton || 1,
            cartons_dispatched: parseInt(g.cartons_dispatched, 10) || 1,
            dispatched_qty: parseInt(g.cartons_dispatched, 10) || 1
          };
        })
      };
      setViewTransferModal(res.transfer || newlyCreated);
    } catch (err) {
      toast.error((isPt ? "Erro ao criar transferência: " : "Error creating transfer: ") + err.message);
    }
  }

  function openVerifyTransferModal(trf) {
    const initialMap = {};
    [...(trf.items || []), ...(trf.gift_items || [])].forEach((it) => {
      if (it.id) {
        initialMap[it.id] = { received_cartons: "", received_loose_qty: "" };
      }
    });
    setVerifyItemInputs(initialMap);
    setVerifyNotes("");
    setReviewTransferModal(trf);
  }

  async function handleConfirmApproveTransfer(transferId) {
    if (!reviewTransferModal) return;
    const allLines = [...(reviewTransferModal.items || []), ...(reviewTransferModal.gift_items || [])];
    const itemsPayload = [];
    let anyMismatch = false;

    for (const row of allLines) {
      const inp = verifyItemInputs[row.id] || { received_cartons: "", received_loose_qty: "" };
      const hasAny = inp.received_cartons !== "" || inp.received_loose_qty !== "";
      if (!hasAny) {
        toast.error(
          t(
            "shipments.approveModal.fillAllVerified",
            "Please enter the verified quantity (Cartons and/or Loose; enter 0 if none) for every line item."
          )
        );
        return;
      }
      const rc = inp.received_cartons === "" ? 0 : Math.max(0, parseInt(inp.received_cartons, 10) || 0);
      const rl = inp.received_loose_qty === "" ? 0 : Math.max(0, parseInt(inp.received_loose_qty, 10) || 0);
      const pack = Math.max(1, parseInt(row.carton_packing, 10) || 1);
      const isGift = (row.item_category || "").toUpperCase() === "GIFT_ARTICLE";
      const recUnits = isGift ? rc + rl : rc * pack + rl;
      if (recUnits !== (parseInt(row.dispatched_qty, 10) || 0)) {
        anyMismatch = true;
      }
      itemsPayload.push({ item_id: row.id, received_cartons: rc, received_loose_qty: rl });
    }

    if (anyMismatch && verifyNotes.trim().length < 3) {
      toast.error(
        t(
          "shipments.approveModal.notesRequiredMismatch",
          "Please enter Approver Verification Comments explaining the discrepancy (min 3 characters)."
        )
      );
      return;
    }

    setApprovingTransfer(true);
    try {
      const res = await apiRequest(`/shipments/transfers/${transferId}/approve`, "POST", {
        items: itemsPayload,
        verification_notes: verifyNotes.trim() || null
      });
      setReviewTransferModal(null);
      toast.success(
        res?.message ||
          t("shipments.transferApproved", "Transfer verified & approved! Stock added to your Arrivals column.")
      );
      loadData();
    } catch (err) {
      toast.error((isPt ? "Erro na aprovação: " : "Approval error: ") + err.message);
    } finally {
      setApprovingTransfer(false);
    }
  }

  // --- Excel (.xlsx) Exporters (Clean Standard Block Layout, Strict EN / PT) ---
  function exportConsolidatedArrivalsToExcel() {
    if (activeFilteredArrivals.length === 0) {
      toast.warning(t("shipments.noArrivalsExport", "No active shipment arrivals match the selected filter."));
      return;
    }
    const periodLabel = monthFilter === "all" ? (isPt ? "Todos" : "All_Months") : monthFilter;
    const filename = isPt
      ? `Chegadas_Consolidadas_${periodLabel}.xlsx`
      : `Consolidated_Arrivals_${periodLabel}.xlsx`;

    const S = XLSX_STYLE;
    const richRows = [];
    const formatDdMmYyyy = (iso) => {
      if (!iso) return "";
      const parts = String(iso).slice(0, 10).split("-");
      return parts.length === 3 ? `${parts[2]}-${parts[1]}-${parts[0]}` : iso;
    };

    const colHeaders = isPt
      ? [
          "Fatura N.º",
          "Contentor / Lote Aéreo",
          "Modo",
          "Produtos",
          "SKU",
          "Embalagem",
          "T. Cx.",
          "T. Unid.",
          "Cx. Rec.",
          "Unid. Rec.",
          "Falta / Sobra (Unid.)",
          "Lote / Batch",
          "Validade",
          "Observações"
        ]
      : [
          "Invoice No",
          "Container / Airlot No",
          "Freight Mode",
          "Products",
          "SKU",
          "PKG",
          "T.Ctns",
          "T.Units",
          "Rcvd.Ctns",
          "Rcvd.Units",
          "Shortage / Surplus",
          "Batch #",
          "Expiry",
          "Remarks"
        ];

    const colWidths = [18, 18, 13, 34, 18, 15, 11, 13, 12, 13, 14, 14, 13, 24];

    activeFilteredArrivals.forEach((arr, arrIdx) => {
      const shipNum = arr.shipment_number || arr.arrival_number || "";
      const auditTag = arr.is_edited
        ? isPt ? `EDITADO (${arr.edit_count || 1}x)` : `EDITED (${arr.edit_count || 1}x)`
        : isPt ? "VERIFICADO" : "VERIFIED";
      const whShort = (arr.warehouse_name || "").split("(")[0].trim() || `WH-${arr.warehouse_id}`;

      // 1. Simple Info Banner Row (Light Neutral Slate, black bold text)
      richRows.push({
        height: 21,
        cells: [
          { v: shipNum, s: S.BANNER_CENTER_BOLD },
          { v: `${isPt ? "Chegada" : "Arrival"}: ${formatDdMmYyyy(arr.received_date)}`, s: S.BANNER_INFO },
          { v: `${isPt ? "Lote" : "Lot"}: ${arr.lot_size || "—"}`, s: S.BANNER_INFO },
          { v: `${isPt ? "Armazém" : "Warehouse"}: ${whShort}`, s: S.BANNER_INFO },
          { v: `BL / AWB: ${arr.tracking_bl_number || "—"}`, s: S.BANNER_INFO },
          { v: auditTag, s: S.BANNER_CENTER_BOLD },
          ...Array.from({ length: 8 }, () => ({ v: "", s: S.BANNER_INFO }))
        ]
      });

      // 2. Single Colored Column Heading Row
      richRows.push({
        height: 23,
        cells: colHeaders.map((h) => ({ v: h, s: S.SLATE_HEADER }))
      });

      let blkTotCtns = 0;
      let blkTotUnits = 0;
      let blkRecvCtns = 0;
      let blkRecvUnits = 0;
      let blkVariance = 0;

      // 3. Normal Plain Data Rows
      (arr.items || []).forEach((it, idx) => {
        const tc = Number(it.total_cartons) || 0;
        const tu = Number(it.total_units) || 0;
        const rc = Number(it.cartons_received) || 0;
        const ru = Number(it.units_received) || 0;
        const itemVar = ru - tu;

        blkTotCtns += tc;
        blkTotUnits += tu;
        blkRecvCtns += rc;
        blkRecvUnits += ru;
        blkVariance += itemVar;

        const pkgText = it.product_packaging || it.unit_of_measure || `${it.packaging || 1}`;
        richRows.push({
          height: 19,
          cells: [
            { v: idx === 0 ? (arr.invoice_number || "") : "", s: S.CELL_LEFT },
            { v: idx === 0 ? (arr.container_number || "") : "", s: S.CELL_LEFT },
            { v: idx === 0 ? formatFreightMode(arr.freight_type, arr.arrival_type) : "", s: S.CELL_CENTER },
            { v: it.product_name || "", s: S.CELL_LEFT },
            { v: it.sku || "", s: S.CELL_CENTER },
            { v: pkgText, s: S.CELL_CENTER },
            { v: tc, s: S.CELL_RIGHT },
            { v: tu, s: S.CELL_RIGHT },
            { v: rc, s: S.CELL_RIGHT },
            { v: ru, s: S.CELL_RIGHT },
            { v: itemVar > 0 ? `+${itemVar}` : itemVar, s: S.CELL_RIGHT },
            { v: it.batch_number || "—", s: S.CELL_CENTER },
            { v: formatExpiryMonthYear(it.expiry_date), s: S.CELL_CENTER },
            { v: it.remarks || "", s: S.CELL_LEFT }
          ]
        });
      });

      // 4. Clean Neutral Block Totals Row
      richRows.push({
        height: 20,
        cells: [
          { v: "", s: S.TOTAL_LABEL },
          { v: "", s: S.TOTAL_LABEL },
          { v: "", s: S.TOTAL_LABEL },
          { v: isPt ? "Total" : "Total", s: S.TOTAL_LABEL },
          { v: "", s: S.TOTAL_LABEL },
          { v: "", s: S.TOTAL_LABEL },
          { v: blkTotCtns, s: S.TOTAL_PLAIN_RIGHT },
          { v: blkTotUnits, s: S.TOTAL_PLAIN_RIGHT },
          { v: blkRecvCtns, s: S.TOTAL_PLAIN_RIGHT },
          { v: blkRecvUnits, s: S.TOTAL_PLAIN_RIGHT },
          { v: blkVariance > 0 ? `+${blkVariance}` : blkVariance, s: S.TOTAL_PLAIN_RIGHT },
          { v: "", s: S.TOTAL_LABEL },
          { v: "", s: S.TOTAL_LABEL },
          { v: "", s: S.TOTAL_LABEL }
        ]
      });

      // 5. 3 Blank Rows Gap between every Arrival entry
      if (arrIdx < activeFilteredArrivals.length - 1) {
        richRows.push({ height: 16, cells: [] });
        richRows.push({ height: 16, cells: [] });
        richRows.push({ height: 16, cells: [] });
      }
    });

    exportToXlsx(filename, [
      {
        name: isPt ? "Chegadas Consolidadas" : "Consolidated Arrivals",
        colWidths,
        richRows
      }
    ]);
  }

  function formatTransferStatusLabel(statusVal) {
    if (statusVal === "APPROVED") return isPt ? "Entregue e Aprovado" : "Delivered & Approved";
    return isPt ? "Em Trânsito" : "In Transit";
  }

  function buildTransferSheetSpec(transferList, sheetName) {
    const S = XLSX_STYLE;
    const richRows = [];
    const formatDdMmYyyy = (iso) => {
      if (!iso) return "";
      const parts = String(iso).slice(0, 10).split("-");
      return parts.length === 3 ? `${parts[2]}-${parts[1]}-${parts[0]}` : iso;
    };

    const colHeaders = isPt
      ? [
          "Categoria",
          "N.º",
          "Nome do Produto / Artigo",
          "SKU",
          "Validade",
          "Embalagem (Unid/Cx)",
          "Caixas",
          "Unidades",
          "Observações / Notas"
        ]
      : [
          "Category",
          "Sr No",
          "Product / Article Name",
          "SKU",
          "Expiry Date",
          "Carton Packing",
          "Quantity of Cartons",
          "Units (Cartons x Packing)",
          "Remarks / Notes"
        ];

    const colWidths = [24, 10, 36, 18, 15, 20, 18, 22, 26];

    transferList.forEach((trf, trfIdx) => {
      const statusLabel = formatTransferStatusLabel(trf.status || "IN_TRANSIT");
      const fromShort = (trf.from_warehouse_name || "").split("(")[0].trim();
      const toShort = (trf.to_warehouse_name || "").split("(")[0].trim();

      // 1. Simple Info Banner Row
      richRows.push({
        height: 21,
        cells: [
          { v: trf.transfer_number || "", s: S.BANNER_CENTER_BOLD },
          { v: `${isPt ? "Data" : "Date"}: ${formatDdMmYyyy(trf.transfer_date)}`, s: S.BANNER_INFO },
          { v: `${fromShort} -> ${toShort}`, s: S.BANNER_INFO },
          { v: `${isPt ? "Lote" : "Lot"}: ${trf.lot_size || "—"}`, s: S.BANNER_INFO },
          { v: `${trf.driver_name || ""} | ${trf.vehicle_plate || ""}`, s: S.BANNER_INFO },
          { v: statusLabel, s: S.BANNER_CENTER_BOLD },
          { v: "", s: S.BANNER_INFO },
          { v: "", s: S.BANNER_INFO },
          { v: "", s: S.BANNER_INFO }
        ]
      });

      // 2. Single Colored Column Heading Row
      richRows.push({
        height: 23,
        cells: colHeaders.map((h) => ({ v: h, s: S.SLATE_HEADER }))
      });

      let blkCartons = 0;
      let blkUnits = 0;

      // 3. Normal Plain Medicine Rows
      (trf.items || []).forEach((it, idx) => {
        const c = Number(it.cartons_dispatched) || 0;
        const u = Number(it.dispatched_qty) || 0;
        blkCartons += c;
        blkUnits += u;
        richRows.push({
          height: 19,
          cells: [
            { v: isPt ? "Medicamento" : "Medicine", s: S.CELL_CENTER },
            { v: idx + 1, s: S.CELL_CENTER },
            { v: it.product_name || "", s: S.CELL_LEFT },
            { v: it.sku || "", s: S.CELL_CENTER },
            { v: it.expiry_date ? formatExpiryMonthYear(it.expiry_date) : "—", s: S.CELL_CENTER },
            { v: Number(it.carton_packing) || 1, s: S.CELL_CENTER },
            { v: c, s: S.CELL_RIGHT },
            { v: u, s: S.CELL_RIGHT },
            { v: idx === 0 ? (trf.notes || "") : "", s: S.CELL_LEFT }
          ]
        });
      });

      // 4. Normal Plain Gift / Substitution Rows
      (trf.gift_items || []).forEach((g, idx) => {
        const gc = Number(g.cartons_dispatched) || 0;
        blkCartons += gc;
        richRows.push({
          height: 19,
          cells: [
            { v: isPt ? "Artigo para Substituição" : "Gift / Substitution", s: S.CELL_CENTER },
            { v: idx + 1, s: S.CELL_CENTER },
            { v: g.custom_item_name || g.product_name || "", s: S.CELL_LEFT },
            { v: g.sku || "GIFT", s: S.CELL_CENTER },
            { v: "—", s: S.CELL_CENTER },
            { v: "—", s: S.CELL_CENTER },
            { v: gc, s: S.CELL_RIGHT },
            { v: "—", s: S.CELL_CENTER },
            { v: "", s: S.CELL_LEFT }
          ]
        });
      });

      // 5. Clean Neutral Block Totals Row
      richRows.push({
        height: 20,
        cells: [
          { v: "", s: S.TOTAL_LABEL },
          { v: "", s: S.TOTAL_LABEL },
          { v: isPt ? "Total" : "Total", s: S.TOTAL_LABEL },
          { v: "", s: S.TOTAL_LABEL },
          { v: "", s: S.TOTAL_LABEL },
          { v: "", s: S.TOTAL_LABEL },
          { v: blkCartons, s: S.TOTAL_PLAIN_RIGHT },
          { v: blkUnits, s: S.TOTAL_PLAIN_RIGHT },
          { v: "", s: S.TOTAL_LABEL }
        ]
      });

      // 6. 3 Blank Rows Gap between every Transfer entry
      if (trfIdx < transferList.length - 1) {
        richRows.push({ height: 16, cells: [] });
        richRows.push({ height: 16, cells: [] });
        richRows.push({ height: 16, cells: [] });
      }
    });

    return { name: sheetName, colWidths, richRows };
  }

  function exportTransferManifestToExcel(trf) {
    const safeNum = (trf.transfer_number || "TR").replace("/", "_");
    const filename = isPt
      ? `Nota_Transferencia_${safeNum}_${trf.transfer_date}.xlsx`
      : `Transfer_Note_${safeNum}_${trf.transfer_date}.xlsx`;
    exportToXlsx(filename, [
      buildTransferSheetSpec([trf], isPt ? "Nota de Transferência" : "Transfer Note")
    ]);
  }

  function exportConsolidatedTransfersToExcel() {
    if (filteredTransfers.length === 0) {
      toast.warning(t("shipments.noTransfersExport", "No inter-warehouse transfers match the selected filter."));
      return;
    }
    const periodLabel = monthFilter === "all" ? (isPt ? "Todos" : "All_Months") : monthFilter;
    const filename = isPt
      ? `Transferencias_Consolidadas_${periodLabel}.xlsx`
      : `Consolidated_Transfers_${periodLabel}.xlsx`;
    exportToXlsx(filename, [
      buildTransferSheetSpec(filteredTransfers, isPt ? "Transferências" : "Consolidated Transfers")
    ]);
  }

  async function handleProductCreated(newProd) {
    setProducts((prev) => {
      const exists = prev.some((p) => p.id === newProd.id);
      const next = exists ? prev.map((p) => (p.id === newProd.id ? newProd : p)) : [newProd, ...prev];
      return next.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    });

    if (viewMode === "create-transfer") {
      setTransferLines((prev) => {
        const pkg = parseInt(newProd.units_per_carton, 10) || 1;
        const emptyIdx = prev.findIndex((row) => !row.product_id);
        const populated = {
          product_id: newProd.id,
          sku: newProd.sku,
          product_packaging: newProd.product_packaging || "",
          carton_packing: pkg,
          cartons_dispatched: 1,
          dispatched_qty: pkg
        };
        if (emptyIdx !== -1) {
          const next = [...prev];
          next[emptyIdx] = populated;
          return next;
        }
        return [...prev, populated];
      });
    } else {
      setArrivalLines((prev) => {
        const emptyIdx = prev.findIndex((row) => !row.product_id);
        if (emptyIdx !== -1) {
          const next = [...prev];
          next[emptyIdx] = buildLineFromProduct(newProd, next[emptyIdx]);
          return next;
        }
        return [...prev, buildLineFromProduct(newProd, createEmptyArrivalLine())];
      });
    }

    loadActiveProducts();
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
    <div className="p-3 sm:p-5 lg:p-8 flex flex-col gap-3.5 lg:gap-5 max-w-[1600px] mx-auto w-full lg:h-full lg:min-h-0 lg:overflow-hidden font-sans">
      {viewMode === "hub" && (
      <div className={viewTransferModal || viewArrivalModal || deleteArrivalModal ? "flex flex-col gap-5 lg:flex-1 lg:min-h-0 no-print" : "flex flex-col gap-5 lg:flex-1 lg:min-h-0"}>
      {/* Top Header */}
      <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/90 pb-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
              <Ship className="w-5 h-5 text-indigo-600" />
              <span>{t("shipments.title", "Arrival & Transfer Hub")}</span>
            </h1>
            <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-bold border border-indigo-200">
              {isAllScope ? t("allWarehousesConsolidated", "All Warehouses (Consolidated)") : activeWarehouse?.name || "Mulemba Distribution HQ"}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {t("shipments.subtitle", "Port container & airlot verification, Bill of Lading (BL) customs clearance, and inter-branch logistics.")}
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            onClick={openAddArrivalPage}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t("shipments.addArrival", "+ Add Shipment Arrival")}</span>
          </button>
          <button
            onClick={openCreateTransferPage}
            className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span>{t("shipments.createTransfer", "+ Create Transfer")}</span>
          </button>
        </div>
      </div>

      <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto space-y-6 pr-0.5">
      {/* 4 PaceUI KPI Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bento-card p-4 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">{t("shipments.kpiInwardShipments", "Inward Shipments")}</div>
            <div className="text-2xl font-black text-slate-900 mt-1">{activeFilteredArrivals.length}</div>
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
              {activeFilteredArrivals.reduce((sum, a) => sum + (a.total_units || 0), 0).toLocaleString()}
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
            <div className="text-2xl font-black text-slate-900 mt-1">{monthFilteredTransfers.length}</div>
            <div className="text-[11px] font-semibold text-indigo-600 mt-0.5">
              {monthFilteredTransfers.filter((trf) => trf.status === "IN_TRANSIT").length} {t("shipments.statusTransit", "In Transit")}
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
              {activeFilteredArrivals.reduce((sum, a) => sum + (a.total_shortage_units || 0), 0).toLocaleString()}
            </div>
            <div className="text-[11px] font-semibold text-slate-600 mt-0.5 flex items-center gap-2">
              <span className="text-rose-500">{t("shipments.kpiShortagesDesc", "Units short from manifest")}</span>
              {activeFilteredArrivals.reduce((sum, a) => sum + (a.total_surplus_units || 0), 0) > 0 && (
                <span className="text-emerald-600 font-bold">
                  • +{activeFilteredArrivals.reduce((sum, a) => sum + (a.total_surplus_units || 0), 0).toLocaleString()}{" "}
                  {t("shipments.modalArrival.surplusTag", "Surplus")}
                </span>
              )}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-100 flex items-center justify-center text-rose-600">
            <AlertCircle className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Tabs + Month Filter Pill Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200 text-xs font-bold shadow-2xs overflow-x-auto">
          <button
            onClick={() => setTab("arrivals")}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-all cursor-pointer whitespace-nowrap ${tab === "arrivals"
              ? "bg-white text-indigo-700 shadow-2xs font-bold"
              : "text-slate-600 hover:text-slate-900"
              }`}
          >
            <Ship className="w-3.5 h-3.5" />
            <span>{t("shipments.tabArrivals", "Shipment Arrivals Manifests")} ({filteredArrivals.length})</span>
          </button>
          <button
            onClick={() => setTab("transfers")}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-all cursor-pointer whitespace-nowrap ${tab === "transfers"
              ? "bg-white text-indigo-700 shadow-2xs font-bold"
              : "text-slate-600 hover:text-slate-900"
              }`}
          >
            <Truck className="w-3.5 h-3.5" />
            <span>{t("shipments.tabTransfers", "Inter-Warehouse Transfers & Notes")} ({monthTransfersCount.all})</span>
          </button>
        </div>

        {/* Monthly Filter Bar */}
        <div className="flex items-center gap-2 text-xs">
          <Calendar className="w-4 h-4 text-slate-400 shrink-0" />
          <span className="font-bold text-slate-600 whitespace-nowrap">
            {t("shipments.monthFilter", "Month Filter:")}
          </span>
          <PortalSelect
            value={monthFilter}
            onChange={(val) => setMonthFilter(val)}
            title={t("shipments.monthFilter", "Month Filter")}
            menuMinWidth={160}
            align="right"
            options={[
              { value: "all", label: t("shipments.allMonths", "All Months") },
              ...availableMonths.map((m) => ({ value: m, label: m })),
            ]}
            className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-mono text-xs font-bold text-slate-800 shadow-2xs"
          />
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
                {t("shipments.arrivalsSubtitle", "Official cargo manifests ordered chronologically (latest at bottom). Click Shipment # to inspect details.")}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={exportConsolidatedArrivalsToExcel}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>{t("common.exportExcel", "Export Excel")}</span>
              </button>
            </div>
          </div>

          {/* Mobile & Portrait Tablet Arrival Cards (< 1024px) */}
          <div className="lg:hidden p-3 grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {filteredArrivals.length === 0 ? (
              <div className="col-span-full py-8 text-center text-xs text-slate-400">
                {t("shipments.noArrivals", "No shipment arrivals recorded yet. Click \"Add Shipment Arrival\" to log new cargo.")}
              </div>
            ) : (
              filteredArrivals.map((a) => {
                const isDeleted = Boolean(a.is_deleted);
                const isEdited = Boolean(a.is_edited);
                const isAir = formatFreightMode(a.freight_type, a.arrival_type) === "Air";
                return (
                  <div
                    key={`mob-arr-${a.id}`}
                    onClick={() => setViewArrivalModal(a)}
                    className={`rounded-2xl border border-slate-200 p-3.5 space-y-2.5 cursor-pointer transition-colors ${
                      isDeleted ? "bg-slate-50 opacity-65" : "bg-white hover:border-indigo-300 shadow-xs"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`font-mono font-black text-sm text-indigo-700 ${isDeleted ? "line-through text-slate-500" : ""}`}>
                            {a.shipment_number || a.arrival_number}
                          </span>
                          <span className={`px-1.5 py-0.5 rounded-md border inline-flex items-center gap-1 text-[10px] font-bold ${
                            isAir ? "bg-sky-50 text-sky-700 border-sky-200" : "bg-emerald-50 text-emerald-700 border-emerald-200"
                          }`}>
                            {isAir ? <Plane className="w-3 h-3" /> : <Ship className="w-3 h-3" />}
                            <span>{isAir ? "Air" : "SEA"}</span>
                          </span>
                          {isAllScope && a.warehouse_name && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-bold">
                              {a.warehouse_name.split(" ")[0]}
                            </span>
                          )}
                          {isEdited && !isDeleted && (
                            <span className="px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-300 text-[9px] font-black uppercase">
                              {t("shipments.audit.editedBadge", "Edited")}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 truncate">
                          {a.received_date} • {a.container_number || "N/A"} • BL: {a.tracking_bl_number}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full border text-[10px] font-bold shrink-0 ${
                          isDeleted
                            ? "bg-rose-50 text-rose-700 border-rose-200"
                            : "bg-emerald-50 text-emerald-700 border-emerald-200"
                        }`}
                      >
                        {isDeleted ? t("shipments.audit.deletedBadge", "DELETED") : t("shipments.statusVerified", "VERIFIED")}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5 font-mono">
                        <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 font-bold">
                          {a.total_cartons?.toLocaleString() || 0} ctns
                        </span>
                        <span className="px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 font-black">
                          {a.total_units?.toLocaleString() || 0} u
                        </span>
                        {!isDeleted && (a.total_shortage_units || 0) > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-bold text-[10px]">
                            -{a.total_shortage_units.toLocaleString()}
                          </span>
                        )}
                        {!isDeleted && (a.total_surplus_units || 0) > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[10px]">
                            +{a.total_surplus_units.toLocaleString()}
                          </span>
                        )}
                      </div>
                      {isSuperAdmin && !isDeleted && (
                        <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => openEditArrivalPage(a)}
                            className="px-2 py-1 rounded-lg border border-slate-200 text-amber-700 bg-amber-50 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Edit2 className="w-3 h-3" />
                            <span>{t("common.edit", "Edit")}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openDeleteArrivalModal(a)}
                            className="p-1.5 rounded-lg border border-rose-200 text-rose-700 bg-rose-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="hidden lg:block overflow-auto max-h-[58vh]">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-50 shadow-2xs">
                <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider text-[11px]">
                  <th className="py-3 px-4">{t("shipments.colsArrivals.shipmentNo", "Shipment #")}</th>
                  <th className="py-3 px-4">{t("shipments.colsArrivals.arrivalDate", "Arrival Date")}</th>
                  <th className="py-3 px-4">{t("shipments.colsArrivals.invoiceNo", "Invoice #")}</th>
                  <th className="py-3 px-4">{t("shipments.modalArrival.lotSize", "Lot Size")}</th>
                  <th className="py-3 px-4">{t("shipments.colsArrivals.modeNumber", "Mode & Number")}</th>
                  <th className="py-3 px-4">{t("shipments.colsArrivals.blAwb", "BL / AWB #")}</th>
                  <th className="py-3 px-4 text-right">{t("common.cartons", "Total Cartons")}</th>
                  <th className="py-3 px-4 text-right">{t("shipments.colsArrivals.receivedUnits", "Received Units")}</th>
                  <th className="py-3 px-4 text-right">{t("shipments.colsArrivals.shortageSurplus", "Shortage / Surplus")}</th>
                  <th className="py-3 px-4 text-center">{t("common.status", "Status")}</th>
                  {isSuperAdmin && (
                    <th className="py-3 px-4 text-right">{t("common.actions", "Actions")}</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {filteredArrivals.length === 0 ? (
                  <tr>
                    <td colSpan={isSuperAdmin ? 11 : 10} className="py-8 text-center text-slate-400">
                      {t("shipments.noArrivals", "No shipment arrivals recorded yet. Click \"Add Shipment Arrival\" to log new cargo.")}
                    </td>
                  </tr>
                ) : (
                  filteredArrivals.map((a) => {
                    const isDeleted = Boolean(a.is_deleted);
                    const isEdited = Boolean(a.is_edited);
                    return (
                      <tr
                        key={a.id}
                        onClick={() => setViewArrivalModal(a)}
                        title={t("shipments.clickManifestHint", "Click to view full arrival manifest")}
                        className={`transition-colors cursor-pointer ${
                          isDeleted ? "bg-slate-50/80 opacity-65 hover:bg-slate-100/80" : "hover:bg-indigo-50/35"
                        }`}
                      >
                        <td className="py-3 px-4">
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <button
                                type="button"
                                onClick={() => setViewArrivalModal(a)}
                                className={`font-mono font-bold text-indigo-700 hover:text-indigo-900 hover:underline cursor-pointer ${
                                  isDeleted ? "line-through text-slate-500" : ""
                                }`}
                                title={t("shipments.clickManifestHint", "Click to view full arrival manifest")}
                              >
                                {a.shipment_number || a.arrival_number}
                              </button>
                              {isAllScope && a.warehouse_name && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[9px] font-bold">
                                  {a.warehouse_name.split(" ")[0]}
                                </span>
                              )}
                              {isEdited && !isDeleted && (
                                <span
                                  className="px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-300 text-[9px] font-black uppercase tracking-wide cursor-help"
                                  title={`${t("shipments.audit.editedByLabel", "Edited by")}: ${a.edited_by_name || "Super Admin"}\n${t("shipments.audit.editedAtLabel", "At")}: ${a.edited_at ? a.edited_at.slice(0, 16).replace("T", " ") : "—"}\n${t("shipments.audit.reasonLabel", "Reason")}: ${a.edit_reason || "—"}`}
                                >
                                  {t("shipments.audit.editedBadge", "Edited")}
                                  {a.edit_count > 1 ? ` (${a.edit_count}x)` : ""}
                                </span>
                              )}
                              {isDeleted && (
                                <span
                                  className="px-1.5 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-300 text-[9px] font-black uppercase tracking-wide cursor-help"
                                  title={`${t("shipments.audit.deletedByLabel", "Deleted by")}: ${a.deleted_by_name || "Super Admin"}\n${t("shipments.audit.reasonLabel", "Reason")}: ${a.delete_reason || "—"}`}
                                >
                                  {t("shipments.audit.deletedBadge", "Deleted")}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className={`py-3 px-4 text-slate-700 font-mono ${isDeleted ? "line-through" : ""}`}>
                          {a.received_date}
                        </td>
                        <td className={`py-3 px-4 font-mono text-slate-800 ${isDeleted ? "line-through" : ""}`}>
                          {a.invoice_number || "INV-N/A"}
                        </td>
                        <td className={`py-3 px-4 text-slate-600 text-[11px] ${isDeleted ? "line-through" : ""}`}>
                          {a.lot_size || "—"}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-1.5">
                            {formatFreightMode(a.freight_type, a.arrival_type) === "Air" ? (
                              <span className="p-1 rounded-md bg-sky-50 text-sky-700 border border-sky-200 inline-flex items-center gap-1 text-[10px] font-bold">
                                <Plane className="w-3 h-3" />
                                <span>Air</span>
                              </span>
                            ) : (
                              <span className="p-1 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 inline-flex items-center gap-1 text-[10px] font-bold">
                                <Ship className="w-3 h-3" />
                                <span>SEA</span>
                              </span>
                            )}
                            <span className={`font-mono text-slate-900 font-semibold ${isDeleted ? "line-through" : ""}`}>
                              {a.container_number || "N/A"}
                            </span>
                          </div>
                        </td>
                        <td className={`py-3 px-4 font-mono text-slate-600 ${isDeleted ? "line-through" : ""}`}>
                          {a.tracking_bl_number}
                        </td>
                        <td className={`py-3 px-4 text-right font-mono font-semibold text-slate-900 ${isDeleted ? "line-through" : ""}`}>
                          {a.total_cartons?.toLocaleString() || 0} ctns
                        </td>
                        <td className={`py-3 px-4 text-right font-mono font-bold ${isDeleted ? "line-through text-slate-500" : "text-emerald-700"}`}>
                          {a.total_units?.toLocaleString() || 0}
                        </td>
                        <td className="py-3 px-4 text-right font-mono">
                          {!isDeleted && (a.total_shortage_units || 0) > 0 && (a.total_surplus_units || 0) > 0 ? (
                            <div className="flex flex-col items-end gap-1">
                              <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-bold text-[10px]">
                                -{a.total_shortage_units.toLocaleString()} {t("common.units", "units")}
                              </span>
                              <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[10px]">
                                +{a.total_surplus_units.toLocaleString()} {t("common.units", "units")}
                              </span>
                            </div>
                          ) : !isDeleted && (a.total_shortage_units || 0) > 0 ? (
                            <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-bold">
                              -{a.total_shortage_units.toLocaleString()} {t("common.units", "units")}
                            </span>
                          ) : !isDeleted && (a.total_surplus_units || 0) > 0 ? (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold">
                              +{a.total_surplus_units.toLocaleString()} {t("common.units", "units")}
                            </span>
                          ) : (
                            <span className="text-slate-400 font-medium">0</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span
                            className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${
                              isDeleted
                                ? "bg-rose-50 text-rose-700 border-rose-200"
                                : "bg-emerald-50 text-emerald-700 border-emerald-200"
                            }`}
                          >
                            {isDeleted
                              ? t("shipments.audit.deletedBadge", "DELETED")
                              : t("shipments.statusVerified", "VERIFIED")}
                          </span>
                        </td>
                        {isSuperAdmin && (
                          <td className="py-3 px-4 text-right" onClick={(e) => e.stopPropagation()}>
                            {isDeleted ? (
                              <span className="text-[10px] text-slate-400 italic font-semibold">
                                {t("shipments.audit.archivedRow", "Reversed & Archived")}
                              </span>
                            ) : (
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openEditArrivalPage(a)}
                                  className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-amber-700 hover:bg-amber-50 hover:border-amber-200 cursor-pointer"
                                  title={t("shipments.audit.editTooltip", "Edit Shipment Arrival (Super Admin Audit)")}
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openDeleteArrivalModal(a)}
                                  className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-rose-700 hover:bg-rose-50 hover:border-rose-200 cursor-pointer"
                                  title={t("shipments.audit.deleteTooltip", "Soft-Delete Shipment Arrival & Reverse Stock (Super Admin)")}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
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
      )}

      {/* ================= TAB 2: TRANSFERS ================= */}
      {tab === "transfers" && (
        <div className="bento-card overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Truck className="w-4 h-4 text-indigo-600" />
                <span>{t("shipments.transfersTitle", "Inter-Warehouse Consignments & Transfer Notes")}</span>
              </h3>
              <p className="text-xs text-slate-500">
                {t("shipments.transfersSubtitle", "Logistics transfers between Luanda (Mulemba, Palanca) and Benguela (Lobito) with physical portrait transfer notes.")}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setTransferDirFilter("all")}
                  className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                    transferDirFilter === "all"
                      ? "bg-white text-indigo-700 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {t("common.all", "All")} ({monthTransfersCount.all})
                </button>
                <button
                  type="button"
                  onClick={() => setTransferDirFilter("outgoing")}
                  className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                    transferDirFilter === "outgoing"
                      ? "bg-white text-amber-700 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {isPt ? "Saídas (Transferências)" : "Outgoing Transfers"} ({monthTransfersCount.outgoing})
                </button>
                <button
                  type="button"
                  onClick={() => setTransferDirFilter("incoming")}
                  className={`px-3 py-1 rounded-lg transition-all cursor-pointer inline-flex items-center gap-1.5 ${
                    transferDirFilter === "incoming"
                      ? "bg-white text-emerald-700 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <span>
                    {isPt ? "Entradas (Chegadas)" : "Incoming Arrivals"} ({monthTransfersCount.incoming})
                  </span>
                  {monthTransfersCount.incomingPending > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-800 text-[9px] font-black">
                      {monthTransfersCount.incomingPending}
                    </span>
                  )}
                </button>
              </div>
              <button
                type="button"
                onClick={exportConsolidatedTransfersToExcel}
                className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>{t("common.exportExcel", "Export Excel")}</span>
              </button>
            </div>
          </div>

          {/* Mobile & Portrait Tablet Transfer Cards (< 1024px) */}
          <div className="lg:hidden p-3 grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {filteredTransfers.length === 0 ? (
              <div className="col-span-full py-8 text-center text-xs text-slate-400">
                {t("shipments.noTransfers", "No inter-warehouse transfers recorded yet. Click \"Create Transfer\" to dispatch stock.")}
              </div>
            ) : (
              filteredTransfers.map((trf) => {
                const showAsIncoming = isAllScope ? trf.status === "APPROVED" : Boolean(trf.is_incoming);
                const canEdit =
                  trf.status === "IN_TRANSIT" &&
                  (isSuperAdmin ||
                    (user?.role?.code === "SUPERVISOR" &&
                      trf.from_warehouse_id === (user?.warehouse?.id ?? user?.warehouse_id)));
                const canApprove =
                  (trf.is_incoming ||
                    (["SUPER_ADMIN", "HQ_ADMIN"].includes(user?.role?.code) &&
                      (isAllScope || trf.to_warehouse_id === activeWarehouse?.id))) &&
                  trf.status === "IN_TRANSIT";
                return (
                  <div
                    key={`mob-trf-${trf.id}`}
                    className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2.5 shadow-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => setViewTransferModal(trf)}
                            className="font-mono font-black text-sm text-indigo-700 hover:underline cursor-pointer"
                          >
                            {trf.transfer_number}
                          </button>
                          <span className="text-xs font-bold text-slate-900 inline-flex items-center gap-1">
                            <span>{(trf.from_warehouse_name || "").split(" ")[0]}</span>
                            <ArrowRight className="w-3 h-3 text-slate-400" />
                            <span className="text-indigo-600">{(trf.to_warehouse_name || "").split(" ")[0]}</span>
                          </span>
                          {(!isAllScope || transferDirFilter !== "all") && (
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase border ${
                                showAsIncoming
                                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                  : "bg-amber-50 text-amber-800 border-amber-200"
                              }`}
                            >
                              {showAsIncoming ? (isPt ? "CHEGADA" : "ARRIVAL") : isPt ? "SAÍDA" : "TRANSFER"}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 truncate">
                          {trf.transfer_date} {trf.lot_size ? `• Lot ${trf.lot_size}` : ""} • {trf.driver_name} ({trf.vehicle_plate})
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${
                          trf.status === "APPROVED"
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : "bg-amber-50 text-amber-700 border-amber-200"
                        }`}
                      >
                        {formatTransferStatusLabel(trf.status || "IN_TRANSIT")}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5 font-mono">
                        <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 font-bold">
                          {trf.total_cartons?.toLocaleString() || 0} {isPt ? "cxs" : "ctns"}
                        </span>
                        <span className="px-2 py-0.5 rounded-lg bg-indigo-50 text-indigo-700 font-black">
                          {trf.total_units?.toLocaleString() || 0} u
                        </span>
                        {trf.status === "APPROVED" && trf.verification_status === "DISCREPANCY" && (
                          <span className="px-1.5 py-0.5 rounded-full text-[9px] font-black bg-rose-50 text-rose-700 border border-rose-200">
                            {t("shipments.approveModal.discrepancyPill", "Discrepancy")}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setViewTransferModal(trf)}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 text-slate-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Printer className="w-3 h-3 text-indigo-600" />
                          <span>{t("common.printNote", "Print Note")}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadTransferNotePdf(trf, extractDestinationBranch(trf.to_warehouse_name), language)}
                          className="p-1.5 rounded-lg border border-slate-200 text-rose-700 cursor-pointer"
                          title="PDF"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => exportTransferManifestToExcel(trf)}
                          className="p-1.5 rounded-lg border border-slate-200 text-emerald-700 cursor-pointer"
                          title="Excel"
                        >
                          <FileSpreadsheet className="w-3.5 h-3.5" />
                        </button>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openEditTransferPage(trf)}
                            className="px-2 py-1 rounded-lg border border-amber-200 text-amber-700 bg-amber-50 text-[11px] font-bold cursor-pointer"
                          >
                            <Edit2 className="w-3 h-3" />
                          </button>
                        )}
                        {canApprove && (
                          <button
                            type="button"
                            onClick={() => openVerifyTransferModal(trf)}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3 h-3" />
                            <span>{t("shipments.verifyApproveBtn", "Verify & Approve")}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="hidden lg:block overflow-auto max-h-[58vh]">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-50 shadow-2xs">
                <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider text-[11px]">
                  <th className="py-3 px-4">{t("shipments.colsTransfers.trn", "Transfer Note #")}</th>
                  <th className="py-3 px-4">{t("shipments.colsTransfers.date", "Initiation Date")}</th>
                  <th className="py-3 px-4">{t("shipments.modalTransfer.lotSize", "Lot Size")}</th>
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
                {filteredTransfers.length === 0 ? (
                  <tr>
                    <td colSpan="10" className="py-8 text-center text-slate-400">
                      {t("shipments.noTransfers", "No inter-warehouse transfers recorded yet. Click \"Create Transfer\" to dispatch stock.")}
                    </td>
                  </tr>
                ) : (
                  filteredTransfers.map((trf) => (
                    <tr key={trf.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="py-3 px-4 font-mono font-bold text-indigo-700">
                        <button
                          type="button"
                          onClick={() => setViewTransferModal(trf)}
                          className="hover:underline cursor-pointer"
                          title={t("shipments.viewDetailsAudit", "View Transfer Note & Verification Audit")}
                        >
                          {trf.transfer_number}
                        </button>
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-700">{trf.transfer_date}</td>
                      <td className="py-3 px-4 text-slate-600 text-[11px]">{trf.lot_size || "—"}</td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1.5 font-semibold text-slate-900 flex-wrap">
                          <span>{(trf.from_warehouse_name || "").split(" ")[0]}</span>
                          <ArrowRight className="w-3 h-3 text-slate-400" />
                          <span className="text-indigo-600">{(trf.to_warehouse_name || "").split(" ")[0]}</span>
                          {(!isAllScope || transferDirFilter !== "all") && (() => {
                            const showAsIncoming = isAllScope
                              ? trf.status === "APPROVED"
                              : Boolean(trf.is_incoming);
                            return (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase border ${
                                  showAsIncoming
                                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                    : "bg-amber-50 text-amber-800 border-amber-200"
                                }`}
                              >
                                {showAsIncoming
                                  ? isPt
                                    ? "CHEGADA"
                                    : "ARRIVAL"
                                  : isPt
                                  ? "SAÍDA"
                                  : "TRANSFER"}
                              </span>
                            );
                          })()}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-700">
                        <div>{trf.driver_name}</div>
                        <div className="text-[10px] font-mono text-slate-400">{trf.vehicle_plate}</div>
                      </td>
                      <td className="py-3 px-4 text-center font-mono">
                        <div>{trf.items?.length || 0} {t("products.medicines", "Medicines").toLowerCase()}</div>
                        {(trf.gift_items?.length || 0) > 0 && (
                          <div className="text-[10px] text-amber-700 font-bold">
                            +{trf.gift_items.length} {t("shipments.gifts.badge", "gifts")}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold text-slate-800">
                        {trf.total_cartons?.toLocaleString() || 0} {isPt ? "cxs" : "ctns"}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-indigo-700">
                        {trf.total_units?.toLocaleString() || 0}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <div className="inline-flex flex-col items-center gap-1">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${trf.status === "APPROVED"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : "bg-amber-50 text-amber-700 border-amber-200"
                              }`}
                          >
                            {formatTransferStatusLabel(trf.status || "IN_TRANSIT")}
                          </span>
                          {trf.status === "APPROVED" && trf.verification_status === "DISCREPANCY" && (
                            <span className="px-1.5 py-0.5 rounded-full text-[9px] font-black bg-rose-50 text-rose-700 border border-rose-200">
                              {t("shipments.approveModal.discrepancyPill", "Discrepancy")}
                            </span>
                          )}
                          {trf.status === "APPROVED" && trf.verification_status === "MATCHED" && (
                            <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              {t("shipments.approveModal.matchedPill", "Verified Match")}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => setViewTransferModal(trf)}
                            className="px-2.5 py-1 rounded-lg border border-slate-200 text-slate-700 hover:text-indigo-600 hover:bg-indigo-50/50 flex items-center gap-1 text-[11px] font-bold cursor-pointer"
                            title={t("shipments.modalTransfer.printPaperBtn", "Print / Download Transfer Note")}
                          >
                            <Printer className="w-3 h-3 text-indigo-600" />
                            <span>{t("common.printNote", "Print Note")}</span>
                          </button>
                          <button
                            onClick={() => downloadTransferNotePdf(trf, extractDestinationBranch(trf.to_warehouse_name), language)}
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                            title={t("shipments.downloadPdfBtn", "Download Transfer Note PDF")}
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => exportTransferManifestToExcel(trf)}
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                            title={t("common.exportExcel", "Export Excel (.xlsx)")}
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5" />
                          </button>
                          {trf.status === "IN_TRANSIT" &&
                            (isSuperAdmin ||
                              (user?.role?.code === "SUPERVISOR" &&
                                trf.from_warehouse_id === (user?.warehouse?.id ?? user?.warehouse_id))) && (
                              <button
                                type="button"
                                onClick={() => openEditTransferPage(trf)}
                                className="p-1.5 rounded-lg border border-amber-200 text-amber-700 bg-amber-50 hover:bg-amber-100 cursor-pointer"
                                title={t("shipments.editTransferBtn", isPt ? "Editar Transferência" : "Edit Transfer")}
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          {(trf.is_incoming || (["SUPER_ADMIN", "HQ_ADMIN"].includes(user?.role?.code) && (isAllScope || trf.to_warehouse_id === activeWarehouse?.id))) &&
                            trf.status === "IN_TRANSIT" && (
                            <button
                              type="button"
                              onClick={() => openVerifyTransferModal(trf)}
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1 text-[11px] font-bold shadow-2xs cursor-pointer"
                            >
                              <Check className="w-3 h-3" />
                              <span>{t("shipments.verifyApproveBtn", "Verify & Approve")}</span>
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
      </div>
      </div>
      )}

      {/* ================= FULL PAGE VIEW: ADD / EDIT SHIPMENT ARRIVAL ================= */}
      {(viewMode === "add-arrival" || viewMode === "edit-arrival") && (
        <div className="flex flex-col gap-5 lg:flex-1 lg:min-h-0 animate-fadeIn">
          {/* Top Full-Page Header */}
          <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/90 pb-4">
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => {
                  setEditingArrival(null);
                  setViewMode("hub");
                }}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{t("shipments.backToHub", "Back to Shipments & Transfers")}</span>
              </button>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
                  <Ship className={`w-5 h-5 ${viewMode === "edit-arrival" ? "text-amber-600" : "text-emerald-600"}`} />
                  <span>
                    {viewMode === "edit-arrival"
                      ? t("shipments.audit.editTitle", "Edit Shipment Arrival (Super Admin Audit)")
                      : t("shipments.modalArrival.title", "Add Shipment Arrival")}
                  </span>
                </h1>
                <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-bold border border-indigo-200">
                  {editingArrival?.warehouse_name || scopedFormWhName}
                </span>
                {shipmentNumber && (
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-mono font-bold border border-emerald-200">
                    #{shipmentNumber}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                {viewMode === "edit-arrival"
                  ? t("shipments.audit.editSubtitle", "Modifications automatically adjust stock batches and log a permanent forensic before/after snapshot.")
                  : t("shipments.modalArrival.subtitle", "Log incoming pharmaceutical cargo manifest with expected vs received quantities.")}
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmitArrival} className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto pr-0.5 space-y-5 text-xs">
            {/* Super Admin Forensic Edit Reason + Finalized Override Banner */}
            {viewMode === "edit-arrival" && editingArrival && (
              <div className="bento-card p-5 border-amber-300 bg-amber-50/60 space-y-3">
                <div className="flex items-center gap-2 text-amber-900 font-bold text-sm">
                  <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>{t("shipments.audit.forensicBannerTitle", "Super Admin Audit Control")}</span>
                </div>
                <div>
                  <label className="block text-slate-800 font-bold mb-1">
                    {t("shipments.audit.editReasonField", "Reason for Editing Shipment Arrival")} <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    placeholder={t("shipments.audit.editReasonPlaceholder", "e.g. Corrected supplier invoice count from 50 to 48 cartons")}
                    value={editReason}
                    onChange={(e) => setEditReason(e.target.value)}
                    className="w-full px-3 py-2 border border-amber-300 rounded-xl bg-white text-xs font-medium focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                </div>
                {editImpact?.is_finalized_session && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 space-y-2">
                    <div className="flex items-start gap-2 text-rose-800 font-semibold text-xs">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                      <span>
                        {t(
                          "shipments.audit.finalizedWarning",
                          `Notice: Daily Book Stock for ${editImpact.received_date} is already FINALIZED. Saving changes will recalculate that day's Arrivals / Book Stock / Difference columns.`
                        )}
                      </span>
                    </div>
                    <label className="flex items-center gap-2 text-xs font-bold text-rose-900 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={confirmFinalizedOverride}
                        onChange={(e) => setConfirmFinalizedOverride(e.target.checked)}
                        className="rounded border-rose-300 text-rose-600"
                      />
                      <span>{t("shipments.audit.confirmOverrideCheck", "I confirm Super-Admin override to recalculate finalized Daily Book Stock")}</span>
                    </label>
                  </div>
                )}
              </div>
            )}

            {/* Row 1: All 7 Mandatory Header Fields Marked with Red * */}
            <div className="bento-card p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label className="block text-slate-700 font-bold mb-1 flex items-center justify-between">
                    <span>
                      {t("shipments.modalArrival.shipmentNumYear", "Number / Year Of Shipment")} <span className="text-rose-500">*</span>
                    </span>
                    <span className="text-[10px] font-semibold text-indigo-600 flex items-center gap-0.5">
                      <Lock className="w-2.5 h-2.5" />
                      {t("shipments.modalArrival.autoBadge", "Auto")}
                    </span>
                  </label>
                  <input
                    type="text"
                    readOnly
                    required
                    value={shipmentNumber}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-slate-100 text-slate-700 font-mono font-bold text-xs cursor-not-allowed select-all"
                    title={t("shipments.modalArrival.autoGeneratedTooltip", "Auto-generated sequence (Read-only)")}
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    {t("shipments.modalArrival.arrivalDate", "Arrival Date")} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={arrivalDate}
                    onChange={(e) => {
                      const val = e.target.value;
                      setArrivalDate(val);
                      if (viewMode === "add-arrival") fetchNextShipmentNumber(val);
                    }}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-mono text-xs"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    {t("shipments.modalArrival.lotSize", "Lot Size")} <span className="text-rose-500">*</span>
                  </label>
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
                  <label className="block text-slate-700 font-bold mb-1">
                    {t("shipments.modalArrival.invoiceNumber", "Invoice Number")} <span className="text-rose-500">*</span>
                  </label>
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
                  <label className="block text-slate-700 font-bold mb-1">
                    {t("shipments.modalArrival.freightType", "Freight Type")} <span className="text-rose-500">*</span>
                  </label>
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
                      <span>SEA</span>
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
                      <span>Air</span>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    {freightType === "CONTAINER"
                      ? t("shipments.modalArrival.containerNumber", "Container Number")
                      : t("shipments.modalArrival.airlotNumber", "Airlot Number")}{" "}
                    <span className="text-rose-500">*</span>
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
                  <label className="block text-slate-700 font-bold mb-1">
                    {t("shipments.modalArrival.blAwbNo", "BL / AWB Number")} <span className="text-rose-500">*</span>
                  </label>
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

            {/* Row 3: Multi-product Line Items Full-Width Card (Desktop Table + Mobile Cards) */}
            <div className="bento-card p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">
                    {t("shipments.modalArrival.cargoProducts", `Cargo Manifest Products (${arrivalLines.length} line items)`, { count: arrivalLines.length })}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {t("shipments.modalArrival.cargoHelp", "Type to search products. Packaging details auto-populate as read-only; Batch & Expiry are mandatory for Medicines.")}
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {isSuperAdmin && (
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

              {/* Desktop Table vs Mobile Stacked Cards (avoids hidden required controls) */}
              {!isMobile ? (
              <div className="border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-left text-[11px] border-collapse min-w-[1260px]">
                  <thead className="bg-slate-100 text-slate-700 font-bold uppercase tracking-wider text-[10px]">
                    <tr>
                      <th className="py-2.5 px-3 min-w-[300px] lg:min-w-[340px]">
                        {t("products.cols.name", "Product")} <span className="text-rose-500">*</span>
                      </th>
                      <th className="py-2.5 px-2.5 min-w-[165px]">{t("shipments.modalArrival.productSpecs", "SKU & Packaging (Locked)")}</th>
                      <th className="py-2.5 px-2 text-center w-20">{t("shipments.modalArrival.unitsPerCtn", "Units/Ctn")}</th>
                      <th className="py-2.5 px-2 text-right w-20">
                        {t("common.cartons", "Total Ctns")} <span className="text-rose-500">*</span>
                      </th>
                      <th className="py-2.5 px-2 text-right w-20">{t("common.units", "Total Units")}</th>
                      <th className="py-2.5 px-2 text-right w-20">
                        {t("shipments.modalArrival.recvCtns", "Recv Ctns")} <span className="text-rose-500">*</span>
                      </th>
                      <th className="py-2.5 px-2 text-right w-20">{t("shipments.modalArrival.recvUnits", "Recv Units")}</th>
                      <th className="py-2.5 px-2 text-right text-slate-700 w-24">
                        {t("shipments.colsArrivals.shortageSurplus", "Shortage / Surplus")}
                      </th>
                      <th className="py-2.5 px-2 min-w-[115px]">
                        {t("alerts.colsExpiry.batchNo", "Lot / Batch")} <span className="text-rose-500">*</span>
                      </th>
                      <th className="py-2.5 px-2 min-w-[178px]">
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
                        <tr key={line.uid || idx} className={`${!hasProduct ? "bg-indigo-50/25" : "hover:bg-slate-50/50"} align-top`}>
                          <td className="py-2 px-3 min-w-[300px] lg:min-w-[340px]">
                            <ProductSearchSelect
                              products={products}
                              value={line.product_id}
                              fallbackLabel={line.product_name ? `${line.product_name} (${line.sku})` : ""}
                              onChange={(prod) => handleSelectArrivalProduct(idx, prod)}
                            />
                          </td>
                          <td className="py-2 px-2.5 min-w-[165px]">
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
                              <span className="text-rose-600">-{line.shortage_units.toLocaleString()}</span>
                            ) : (line.surplus_units || 0) > 0 ? (
                              <span className="text-emerald-600">+{line.surplus_units.toLocaleString()}</span>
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
                          <td className="py-2 px-2 min-w-[178px]">
                            {isMedicine ? (
                              <MonthYearInput
                                value={line.expiry_date}
                                disabled={!hasProduct}
                                highlightRequired={hasProduct && isMedicine}
                                onChange={(val) => updateArrivalLine(idx, "expiry_date", val)}
                                className="w-full justify-between"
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
              ) : (
              <div className="space-y-3">
                {arrivalLines.map((line, idx) => {
                  const hasProduct = Boolean(line.product_id);
                  const isMedicine = !hasProduct || (line.product_type || "Medicines") !== "Promotional Articles";
                  return (
                    <div key={line.uid || idx} className={`p-3.5 rounded-xl border ${!hasProduct ? "border-indigo-300 bg-indigo-50/25" : "border-slate-200 bg-slate-50/50"} space-y-3`}>
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-black text-slate-600 uppercase">#{idx + 1}</span>
                        {arrivalLines.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeArrivalLine(idx)}
                            className="text-rose-500 hover:text-rose-700 p-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                          {t("products.cols.name", "Product")} <span className="text-rose-500">*</span>
                        </label>
                        <ProductSearchSelect
                          products={products}
                          value={line.product_id}
                          fallbackLabel={line.product_name ? `${line.product_name} (${line.sku})` : ""}
                          onChange={(prod) => handleSelectArrivalProduct(idx, prod)}
                        />
                      </div>
                      {hasProduct && (
                        <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-[11px]">
                          <span className="font-mono font-bold text-indigo-700">{line.sku}</span>
                          <span className="font-mono font-bold text-slate-600">
                            {line.packaging} {t("common.units", "units")}/ctn
                          </span>
                        </div>
                      )}
                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                            {t("common.cartons", "Total Ctns")} <span className="text-rose-500">*</span>
                          </label>
                          <input
                            type="number"
                            min="0"
                            disabled={!hasProduct}
                            value={line.total_cartons}
                            onChange={(e) => updateArrivalLine(idx, "total_cartons", e.target.value)}
                            className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono font-bold bg-white disabled:bg-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                            {t("shipments.modalArrival.recvCtns", "Recv Ctns")} <span className="text-rose-500">*</span>
                          </label>
                          <input
                            type="number"
                            min="0"
                            disabled={!hasProduct}
                            value={line.cartons_received}
                            onChange={(e) => updateArrivalLine(idx, "cartons_received", e.target.value)}
                            className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono font-bold text-emerald-700 bg-white disabled:bg-slate-100"
                          />
                        </div>
                      </div>
                      {isMedicine && (
                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                              {t("alerts.colsExpiry.batchNo", "Lot / Batch")} <span className="text-rose-500">*</span>
                            </label>
                            <input
                              type="text"
                              required={hasProduct && isMedicine}
                              disabled={!hasProduct}
                              placeholder="BAT-26-01"
                              value={line.batch_number}
                              onChange={(e) => updateArrivalLine(idx, "batch_number", e.target.value)}
                              className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono bg-white disabled:bg-slate-100"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                              {t("alerts.colsExpiry.expiryDate", "Expiry")} <span className="text-rose-500">*</span>
                            </label>
                            <MonthYearInput
                              value={line.expiry_date}
                              disabled={!hasProduct}
                              highlightRequired={hasProduct && isMedicine}
                              onChange={(val) => updateArrivalLine(idx, "expiry_date", val)}
                              className="w-full justify-between py-1.5"
                            />
                          </div>
                        </div>
                      )}
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                          {t("common.remarks", "Remarks")}
                        </label>
                        <input
                          type="text"
                          placeholder={t("common.remarks", "Remarks")}
                          value={line.remarks}
                          onChange={(e) => updateArrivalLine(idx, "remarks", e.target.value)}
                          className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                        />
                      </div>
                      {hasProduct && (
                        <div className="flex items-center justify-between text-[11px] font-mono pt-1 border-t border-slate-200/70">
                          <span className="text-slate-600">
                            {line.total_units?.toLocaleString() || 0} / <strong className="text-emerald-700">{line.units_received?.toLocaleString() || 0}</strong> {t("common.units", "units")}
                          </span>
                          {(line.shortage_units || 0) > 0 && (
                            <span className="text-rose-600 font-bold">
                              -{line.shortage_units} {t("shipments.colsArrivals.shortage", "Shortage")}
                            </span>
                          )}
                          {(line.surplus_units || 0) > 0 && (
                            <span className="text-emerald-600 font-bold">
                              +{line.surplus_units} {t("shipments.modalArrival.surplusTag", "Surplus")}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              )}

              {/* Below Totals Summary Strip */}
              <div className="bg-slate-100 p-3.5 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-4 text-xs font-bold text-slate-800">
                <div className="flex flex-wrap items-center gap-4">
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
                <div className="flex flex-wrap items-center gap-2">
                  {totalShortageUnits > 0 && totalSurplusUnits > 0 && (
                    <>
                      <span className="px-2 py-0.5 rounded-full font-mono text-[11px] bg-rose-50 text-rose-700 border border-rose-200 font-bold">
                        -{totalShortageUnits.toLocaleString()} {t("shipments.colsArrivals.shortage", "Shortage")}
                      </span>
                      <span className="px-2 py-0.5 rounded-full font-mono text-[11px] bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold">
                        +{totalSurplusUnits.toLocaleString()} {t("shipments.modalArrival.surplusTag", "Surplus")}
                      </span>
                    </>
                  )}
                  <span className="text-slate-600">{t("shipments.modalArrival.netVarianceLabel", "Net Variance:")}</span>
                  <span
                    className={`px-2.5 py-1 rounded-full font-mono text-xs ${
                      netArrivalVariance < 0
                        ? "bg-rose-100 text-rose-800 border border-rose-300 font-black"
                        : netArrivalVariance > 0
                        ? "bg-emerald-100 text-emerald-800 border border-emerald-300 font-black"
                        : "bg-slate-100 text-slate-700 border border-slate-300"
                    }`}
                  >
                    {netArrivalVariance < 0
                      ? `${netArrivalVariance.toLocaleString()} ${t("common.units", "Units")}`
                      : netArrivalVariance > 0
                      ? `+${netArrivalVariance.toLocaleString()} ${t("shipments.modalArrival.surplusTag", "Surplus")}`
                      : `0 ${t("common.units", "Units")}`}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setEditingArrival(null);
                  setViewMode("hub");
                }}
                className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                {t("common.cancel", "Cancel")}
              </button>
              <button
                type="submit"
                disabled={savingArrival}
                className={`px-6 py-2.5 rounded-xl text-white text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5 disabled:opacity-60 ${
                  viewMode === "edit-arrival" ? "bg-amber-600 hover:bg-amber-700" : "bg-emerald-600 hover:bg-emerald-700"
                }`}
              >
                <Check className="w-4 h-4" />
                <span>
                  {savingArrival
                    ? t("common.saving", "Saving...")
                    : viewMode === "edit-arrival"
                    ? t("shipments.audit.saveEditBtn", "Save Audited Changes")
                    : t("shipments.modalArrival.saveArrivalBtn", "Log Shipment Arrival")}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================= FULL PAGE VIEW: CREATE / EDIT TRANSFER ================= */}
      {(viewMode === "create-transfer" || viewMode === "edit-transfer") && (
        <div className="flex flex-col gap-5 lg:flex-1 lg:min-h-0 animate-fadeIn">
          {/* Top Full-Page Header */}
          <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/90 pb-4">
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => {
                  setEditingTransfer(null);
                  setViewMode("hub");
                }}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{t("shipments.backToHub", "Back to Shipments & Transfers")}</span>
              </button>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
                  <ArrowLeftRight className="w-5 h-5 text-indigo-600" />
                  <span>
                    {viewMode === "edit-transfer"
                      ? t("shipments.modalTransfer.editTitle", isPt ? "Editar Transferência Inter-Armazéns" : "Edit Inter-Warehouse Transfer")
                      : t("shipments.modalTransfer.title", "Dispatch Inter-Warehouse Transfer")}
                  </span>
                </h1>
                <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-bold border border-indigo-200">
                  {viewMode === "edit-transfer"
                    ? editingTransfer?.from_warehouse_name || scopedFormWhName
                    : editingArrival?.warehouse_name || scopedFormWhName}
                </span>
                {transferNumber && (
                  <span className="px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[11px] font-mono font-bold border border-indigo-200">
                    #{transferNumber}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                {t("shipments.modalTransfer.subtitle", "Select destination branch, initiation date, lot size, medicines, and gift articles.")}
              </p>
            </div>
          </div>

          <form onSubmit={handleCreateTransfer} className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto pr-0.5 space-y-5 text-xs">
            {/* Header Grid: All Mandatory Fields Marked with Red * */}
            <div className="bento-card p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label className="block text-slate-700 font-bold mb-1 flex items-center justify-between">
                    <span>
                      {t("shipments.modalTransfer.numYear", "Transfer Note # / Year")} <span className="text-rose-500">*</span>
                    </span>
                    <span className="text-[10px] font-semibold text-indigo-600 flex items-center gap-0.5">
                      <Lock className="w-2.5 h-2.5" />
                      {t("shipments.modalArrival.autoBadge", "Auto")}
                    </span>
                  </label>
                  <input
                    type="text"
                    readOnly
                    required
                    value={transferNumber}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-slate-100 text-slate-700 font-mono font-bold text-xs cursor-not-allowed select-all"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    {t("shipments.modalTransfer.destWarehouse", "Destination Warehouse")} <span className="text-rose-500">*</span>
                  </label>
                  <PortalSelect
                    required
                    value={destWarehouseId}
                    onChange={(val) => setDestWarehouseId(val)}
                    searchable={false}
                    title={t("shipments.modalTransfer.destWarehouse", "Destination Warehouse")}
                    options={warehouseOptions
                      .filter((w) => w.id !== (viewMode === "edit-transfer" && editingTransfer ? editingTransfer.from_warehouse_id : scopedFormWhId))
                      .map((w) => ({ value: w.id, label: w.name }))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs font-semibold text-slate-800"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    {t("shipments.modalTransfer.transferDate", "Transfer Initiation Date")} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={transferDate}
                    onChange={(e) => {
                      const val = e.target.value;
                      setTransferDate(val);
                      if (viewMode !== "edit-transfer") {
                        fetchNextTransferNumber(val);
                      }
                    }}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-mono text-xs font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    {t("shipments.modalTransfer.lotSize", "Transfer Lot Size")} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 481 Cartons / 1 Truck"
                    value={transferLotSize}
                    onChange={(e) => setTransferLotSize(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs font-semibold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    {t("shipments.modalTransfer.driverName", "Driver Name")} <span className="text-rose-500">*</span>
                  </label>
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
                  <label className="block text-slate-700 font-bold mb-1">
                    {t("shipments.modalTransfer.vehiclePlate", "Vehicle Plate")} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. LD-44-91-AM"
                    value={vehiclePlate}
                    onChange={(e) => setVehiclePlate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-mono text-xs font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    {t("shipments.modalTransfer.purposeNotes", "Remarks / Transfer Notes")}
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Handover before 17:00"
                    value={transferNotes}
                    onChange={(e) => setTransferNotes(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs"
                  />
                </div>
              </div>
            </div>

            {/* Section 1: Pharmaceutical Products to Transfer (Widened Search Bar + Mobile Responsive) */}
            <div className="bento-card p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">
                    {t("shipments.modalTransfer.productsTitle", `Products to Transfer (${transferLines.length} line items)`, { count: transferLines.length })}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {t("shipments.modalTransfer.productsHelp", "Search medicines or products; carton packing locks automatically from catalog.")}
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {isSuperAdmin && (
                    <button
                      type="button"
                      onClick={() => setShowQuickAddModal(true)}
                      className="px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{t("shipments.modalArrival.registerSku", "+ Register New SKU")}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={addTransferLine}
                    className="px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200 font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t("shipments.modalTransfer.addProductLine", "Add Product")}</span>
                  </button>
                </div>
              </div>

              {/* Desktop Table vs Mobile Stacked Transfer Cards */}
              {!isMobile ? (
              <div className="border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-100 text-slate-700 font-bold uppercase tracking-wider text-[10px]">
                    <tr>
                      <th className="py-2.5 px-3 min-w-[360px] lg:min-w-[400px]">
                        {t("products.cols.name", "Product")} <span className="text-rose-500">*</span>
                      </th>
                      <th className="py-2.5 px-3 text-center">{t("shipments.modalTransfer.cartonPacking", "Carton Packing")}</th>
                      <th className="py-2.5 px-3 text-right">
                        {t("shipments.modalTransfer.quantityCartons", "Quantity of Cartons")} <span className="text-rose-500">*</span>
                      </th>
                      <th className="py-2.5 px-3 text-right">{t("shipments.modalTransfer.unitsFormula", "Units (Carton Qty × Packing)")}</th>
                      <th className="py-2.5 px-3 min-w-[210px]">{t("shipments.modalTransfer.fefoSplitCol", "FEFO Expiry Allocation")}</th>
                      <th className="py-2.5 px-2 text-center w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {transferLines.map((line, idx) => {
                      const preview = getFefoSplitPreview(line.product_id, line.cartons_dispatched, line.carton_packing);
                      return (
                      <tr key={line.uid || idx} className={!line.product_id ? "bg-indigo-50/25" : "hover:bg-slate-50/50"}>
                        <td className="py-2 px-3 min-w-[360px] lg:min-w-[400px]">
                          <ProductSearchSelect
                            products={products}
                            value={line.product_id}
                            fallbackLabel={line.product_name ? `${line.product_name} (${line.sku})` : ""}
                            onChange={(prod) => handleSelectTransferProduct(idx, prod)}
                          />
                        </td>
                        <td className="py-2 px-3 text-center">
                          <input
                            type="text"
                            readOnly
                            disabled
                            value={line.product_id ? line.carton_packing : "—"}
                            className="w-20 px-2 py-1.5 border border-slate-200 rounded-lg text-center font-mono font-semibold bg-slate-100 text-slate-600 cursor-not-allowed"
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
                            className="w-24 px-2 py-1.5 border border-slate-200 rounded-lg text-right font-mono font-bold bg-white disabled:bg-slate-50"
                          />
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-indigo-700">
                          {line.dispatched_qty?.toLocaleString() || 0}
                        </td>
                        <td className="py-2 px-3">
                          {!line.product_id ? (
                            <span className="text-[11px] text-slate-400">—</span>
                          ) : preview.splits.length > 0 ? (
                            <div className="space-y-1">
                              <div className="flex flex-wrap gap-1">
                                {preview.splits.map((sp, sIdx) => (
                                  <span
                                    key={sIdx}
                                    className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-mono font-bold"
                                  >
                                    {sp.cartons} {isPt ? "cxs" : "ctns"} • {formatExpiryMonthYear(sp.expiry_date)}
                                  </span>
                                ))}
                              </div>
                              {preview.splits.length > 1 && (
                                <div className="text-[10px] font-bold text-emerald-700">
                                  {isPt ? "Divisão automática FEFO" : "FEFO auto-split applied"}
                                </div>
                              )}
                            </div>
                          ) : (
                            <FefoExpiryBadges lots={preview.lots} isPt={isPt} showCartons={true} />
                          )}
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
                    );
                    })}
                  </tbody>
                </table>
              </div>
              ) : (
              <div className="space-y-3">
                {transferLines.map((line, idx) => (
                  <div key={line.uid || idx} className={`p-3.5 rounded-xl border ${!line.product_id ? "border-indigo-300 bg-indigo-50/25" : "border-slate-200 bg-slate-50/50"} space-y-2.5`}>
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-black text-slate-600 uppercase">#{idx + 1}</span>
                      {transferLines.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeTransferLine(idx)}
                          className="text-rose-500 hover:text-rose-700 p-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                        {t("products.cols.name", "Product")} <span className="text-rose-500">*</span>
                      </label>
                      <ProductSearchSelect
                        products={products}
                        value={line.product_id}
                        fallbackLabel={line.product_name ? `${line.product_name} (${line.sku})` : ""}
                        onChange={(prod) => handleSelectTransferProduct(idx, prod)}
                      />
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                          {t("shipments.modalTransfer.cartonPacking", "Packing")}
                        </label>
                        <input
                          type="text"
                          readOnly
                          disabled
                          value={line.product_id ? line.carton_packing : "—"}
                          className="w-full px-2 py-1.5 border border-slate-200 rounded-lg text-center font-mono bg-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                          {t("shipments.modalTransfer.quantityCartons", "Cartons")} <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="number"
                          min="1"
                          disabled={!line.product_id}
                          value={line.cartons_dispatched}
                          onChange={(e) => updateTransferLine(idx, "cartons_dispatched", e.target.value)}
                          className="w-full px-2 py-1.5 border border-slate-200 rounded-lg text-right font-mono font-bold bg-white disabled:bg-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                          {t("common.units", "Units")}
                        </label>
                        <div className="px-2 py-1.5 rounded-lg bg-indigo-50 border border-indigo-100 text-right font-mono font-bold text-indigo-700">
                          {line.dispatched_qty?.toLocaleString() || 0}
                        </div>
                      </div>
                    </div>
                    {line.product_id && (() => {
                      const mobPrev = getFefoSplitPreview(line.product_id, line.cartons_dispatched, line.carton_packing);
                      return mobPrev.splits.length > 0 ? (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {mobPrev.splits.map((sp, sIdx) => (
                            <span
                              key={sIdx}
                              className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-mono font-bold"
                            >
                              {sp.cartons} {isPt ? "cxs" : "ctns"} • {formatExpiryMonthYear(sp.expiry_date)}
                            </span>
                          ))}
                        </div>
                      ) : null;
                    })()}
                  </div>
                ))}
              </div>
              )}
            </div>

            {/* Section 2: Gift / Promotional & Substitution Articles (Artigos para substituição) */}
            <div className="bento-card p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                    <Gift className="w-4 h-4 text-amber-600" />
                    <span>
                      {t("shipments.gifts.sectionTitle", "Gift / Promotional & Substitution Articles (Artigos para substituição)")}
                    </span>
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {t(
                      "shipments.gifts.sectionSubtitle",
                      "Optional promotional gifts or substitution cartons (e.g., Soap, Mirror, Pens, Calendars) printed below the Sub Total."
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={addGiftLine}
                  className="px-3 py-1.5 rounded-xl bg-amber-50 text-amber-800 hover:bg-amber-100 border border-amber-200 font-bold flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t("shipments.gifts.addBtn", "Add Gift / Substitution Article")}</span>
                </button>
              </div>

              {giftLines.length === 0 ? (
                <div className="px-4 py-4 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-center text-slate-400 text-xs">
                  {t("shipments.gifts.empty", "No gift or substitution articles added. Click \"Add Gift / Substitution Article\" if sending promotional items.")}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {giftLines.map((g, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-xl border border-amber-200/80 bg-amber-50/30 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center"
                    >
                      <div className="sm:col-span-3">
                        <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                          {t("shipments.gifts.sourceMode", "Source")}
                        </label>
                        <PortalSelect
                          value={g.mode}
                          onChange={(val) => updateGiftLine(idx, "mode", val)}
                          searchable={false}
                          title={t("shipments.gifts.sourceMode", "Source")}
                          options={[
                            { value: "custom", label: t("shipments.gifts.customItem", "Custom Gift / Substitution Name") },
                            { value: "catalog", label: t("shipments.gifts.catalogPromo", "Catalog Promotional Item") },
                          ]}
                          className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white text-xs font-semibold text-slate-800"
                        />
                      </div>
                      <div className="sm:col-span-6">
                        <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                          {t("shipments.gifts.itemName", "Article Name")} <span className="text-rose-500">*</span>
                        </label>
                        {g.mode === "catalog" ? (
                          <ProductSearchSelect
                            products={promotionalProducts.length > 0 ? promotionalProducts : products}
                            value={g.product_id}
                            onChange={(prod) => handleSelectGiftCatalogProduct(idx, prod)}
                            placeholder={t("shipments.gifts.searchPromoPlaceholder", "Search promotional article...")}
                          />
                        ) : (
                          <input
                            type="text"
                            required
                            placeholder="e.g. Espelho Mycozema / Calendário / Lapiseira"
                            value={g.custom_item_name}
                            onChange={(e) => updateGiftLine(idx, "custom_item_name", e.target.value)}
                            className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-xs font-semibold"
                          />
                        )}
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                          {t("shipments.gifts.cartons", "Cartons (caixas)")} <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="number"
                          min="1"
                          required
                          value={g.cartons_dispatched}
                          onChange={(e) => updateGiftLine(idx, "cartons_dispatched", e.target.value)}
                          className="w-full px-2.5 py-2 border border-slate-200 rounded-lg text-right font-mono font-bold bg-white"
                        />
                      </div>
                      <div className="sm:col-span-1 flex justify-end pt-4 sm:pt-0">
                        <button
                          type="button"
                          onClick={() => removeGiftLine(idx)}
                          className="text-slate-400 hover:text-rose-600 p-1.5 cursor-pointer"
                          title={t("common.remove", "Remove")}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Combined Consignment Totals Bar */}
              <div className="bg-indigo-50/70 p-4 rounded-xl border border-indigo-200 flex flex-wrap items-center justify-between gap-4 text-xs font-bold text-indigo-950">
                <span>{t("shipments.modalTransfer.consignmentTotals", "Transfer Consignment Totals:")}</span>
                <div className="flex flex-wrap items-center gap-4 font-mono">
                  <span>
                    {t("shipments.gifts.medicinesSubTotal", "Medicines Sub Total:")}{" "}
                    <span className="font-black text-indigo-700">{totalMedicineCartons} {isPt ? "cxs" : "ctns"}</span>
                  </span>
                  {totalGiftCartons > 0 && (
                    <span>
                      {t("shipments.gifts.giftCartonsLabel", "Gift Articles:")}{" "}
                      <span className="font-black text-amber-700">{totalGiftCartons} {isPt ? "cxs" : "ctns"}</span>
                    </span>
                  )}
                  <span>
                    {t("shipments.gifts.grandTotalCartons", "Total das CAIXAS:")}{" "}
                    <span className="font-black text-slate-900">{totalTransferCartons} {isPt ? "cxs" : "ctns"}</span>
                  </span>
                  <span>
                    {t("shipments.modalTransfer.totalUnitsLabel", "Total Units:")}{" "}
                    <span className="font-black text-indigo-800">{totalTransferUnits.toLocaleString()}</span>
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setEditingTransfer(null);
                  setViewMode("hub");
                }}
                className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                {t("common.cancel", "Cancel")}
              </button>
              <button
                type="submit"
                className="px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
              >
                <Check className="w-4 h-4" />
                <span>
                  {viewMode === "edit-transfer"
                    ? t("shipments.modalTransfer.saveEditBtn", isPt ? "Guardar Alterações" : "Save Transfer Changes")
                    : t("shipments.modalTransfer.dispatchBtn", "Dispatch Transfer & Generate Paper")}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================= MODAL 3: PORTRAIT TRANSFER NOTE PRINT & PDF VIEW (PHYSICAL FORMAT + STRICT PT) ================= */}
      {viewTransferModal && (() => {
        const branchName = extractDestinationBranch(viewTransferModal.to_warehouse_name);
        const noteStr = String(viewTransferModal.transfer_number || "01/26");
        const [noteNum, noteYrRaw] = noteStr.includes("/")
          ? noteStr.split("/")
          : [noteStr, String(viewTransferModal.transfer_date || "2026").slice(2, 4)];
        const fullYear = noteYrRaw && noteYrRaw.length === 2 ? `20${noteYrRaw}` : noteYrRaw;
        const formattedDate = viewTransferModal.transfer_date
          ? viewTransferModal.transfer_date.split("-").reverse().join("/")
          : "";
        const medItems = viewTransferModal.items || [];
        const giftItems = viewTransferModal.gift_items || [];
        const medCartons =
          viewTransferModal.medicine_cartons ??
          medItems.reduce((s, it) => s + (parseInt(it.cartons_dispatched, 10) || 0), 0);
        const giftCartons =
          viewTransferModal.gift_cartons ??
          giftItems.reduce((s, g) => s + (parseInt(g.cartons_dispatched, 10) || 0), 0);
        const grandCartons = viewTransferModal.total_cartons ?? medCartons + giftCartons;

        return createPortal(
          <div
            onClick={() => setViewTransferModal(null)}
            className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-4 z-[9990] overflow-y-auto print-modal-backdrop"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bento-card relative max-w-3xl w-full p-4 sm:p-8 space-y-4 sm:space-y-5 my-auto print-portrait-card bg-white shadow-2xl"
            >
              {/* Action Bar (Hidden on print) */}
              <div className="space-y-3 border-b border-slate-100 pb-4 no-print">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Printer className="w-5 h-5 text-indigo-600 shrink-0" />
                    <span className="text-sm font-bold text-slate-900">
                      {isPt
                        ? "Nota de Transferência Oficial (Formato A4 Vertical)"
                        : "Official Transfer Note Paper (Portrait Format)"}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setViewTransferModal(null)}
                    aria-label="Close"
                    className="p-1.5 -mt-1 -mr-1 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0 transition-colors"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => downloadTransferNotePdf(viewTransferModal, branchName, language)}
                    className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{isPt ? "Transferir PDF" : "Download PDF"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>{isPt ? "Imprimir Nota" : "Print Transfer Paper"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => exportTransferManifestToExcel(viewTransferModal)}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                    <span>{isPt ? "Exportar Excel (.xlsx)" : "Export Excel (.xlsx)"}</span>
                  </button>
                </div>
              </div>

              {/* PRINTABLE PHYSICAL DOCUMENT BODY (Strict PT when isPt, matching sample paper) */}
              <div className="overflow-x-auto print:overflow-visible -mx-1 px-1 pb-1">
              <div className="text-slate-900 font-sans print:p-0 border-2 border-slate-900 min-w-[560px] sm:min-w-0">
                {/* Top Split Header Box */}
                <div className="grid grid-cols-12 border-b-2 border-slate-900">
                  <div className="col-span-7 p-3.5 border-r-2 border-slate-900 flex items-start gap-3">
                    <img
                      src="/Logo.PNG"
                      alt="Amaldina Logo"
                      className="w-11 h-11 object-contain border border-slate-200 rounded p-0.5 shrink-0"
                    />
                    <div className="space-y-0.5">
                      <h1 className="text-base sm:text-lg font-black text-rose-800 tracking-tight uppercase">
                        AMALDINA COMÉRCIO GERAL, LDA
                      </h1>
                      <div className="text-[10px] text-slate-700 leading-snug">
                        Rua Direita de Cacuaco, Km 9, Bairro Mulemba
                        <br />
                        NIF / Contribuinte No: 5417088921
                        <br />
                        Luanda, Angola
                      </div>
                    </div>
                  </div>
                  <div className="col-span-5 grid grid-rows-3 text-xs">
                    <div className="grid grid-cols-12 border-b border-slate-900">
                      <div className="col-span-5 px-2.5 py-1.5 font-bold bg-slate-50 border-r border-slate-900 flex items-center justify-end">
                        {isPt ? "Data" : "Date"}
                      </div>
                      <div className="col-span-7 px-2.5 py-1.5 font-mono font-bold flex items-center justify-center">
                        {formattedDate}
                      </div>
                    </div>
                    <div className="grid grid-cols-12 border-b border-slate-900">
                      <div className="col-span-5 px-2.5 py-1.5 font-bold bg-slate-50 border-r border-slate-900 flex items-center justify-end">
                        {isPt ? "Lote" : "Lot Size"}
                      </div>
                      <div className="col-span-7 px-2.5 py-1.5 font-mono font-bold flex items-center justify-center truncate">
                        {viewTransferModal.lot_size || "—"}
                      </div>
                    </div>
                    <div className="grid grid-cols-12">
                      <div className="col-span-5 px-2.5 py-1.5 font-bold bg-slate-50 border-r border-slate-900 flex items-center justify-end text-rose-800">
                        {isPt ? "Nota Transf." : "Tr. Note"}
                      </div>
                      <div className="col-span-4 px-2 py-1.5 font-mono font-black flex items-center justify-center border-r border-slate-900">
                        {noteNum}
                      </div>
                      <div className="col-span-3 px-2 py-1.5 font-mono font-bold flex items-center justify-center">
                        {fullYear}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Logistics Sub-strip */}
                <div className="grid grid-cols-4 border-b border-slate-900 bg-slate-50 text-[10px]">
                  <div className="px-2.5 py-1.5 border-r border-slate-400">
                    <span className="font-bold text-slate-600">{isPt ? "Origem: " : "Origin: "}</span>
                    <span className="font-bold text-slate-900">{extractDestinationBranch(viewTransferModal.from_warehouse_name)}</span>
                  </div>
                  <div className="px-2.5 py-1.5 border-r border-slate-400">
                    <span className="font-bold text-slate-600">{isPt ? "Destino: " : "Dest: "}</span>
                    <span className="font-bold text-indigo-800">{branchName}</span>
                  </div>
                  <div className="px-2.5 py-1.5 border-r border-slate-400">
                    <span className="font-bold text-slate-600">{isPt ? "Motorista: " : "Driver: "}</span>
                    <span className="font-bold text-slate-900">{viewTransferModal.driver_name || "—"}</span>
                  </div>
                  <div className="px-2.5 py-1.5">
                    <span className="font-bold text-slate-600">{isPt ? "Matrícula: " : "Plate: "}</span>
                    <span className="font-mono font-bold text-slate-900">{viewTransferModal.vehicle_plate || "—"}</span>
                  </div>
                </div>

                {/* Banner */}
                <div className="py-2 px-3 bg-indigo-50/70 border-b-2 border-slate-900 text-center">
                  <span className="text-xs sm:text-sm font-black tracking-wide uppercase text-slate-900">
                    {isPt
                      ? `NOTA DE TRANSFERÊNCIA PARA AMALDINA COMÉRCIO GERAL, LDA - ${branchName}`
                      : `TRANSFER NOTE FOR AMALDINA COMÉRCIO GERAL, LDA - ${branchName}`}
                  </span>
                </div>

                {/* Table 1: Medicines */}
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-100 border-b-2 border-slate-900 font-bold text-slate-900">
                      <th className="py-1.5 px-2 border-r border-slate-900 text-center w-11">
                        {isPt ? "S no" : "Sr No"}
                      </th>
                      <th className="py-1.5 px-2.5 border-r border-slate-900">
                        {isPt ? "Nome de Produtos" : "Name of Products"}
                      </th>
                      <th className="py-1.5 px-2 border-r border-slate-900 text-center w-24">
                        {isPt ? "Validade" : "Expiry"}
                      </th>
                      <th className="py-1.5 px-2 border-r border-slate-900 text-center w-28">
                        {isPt ? "Quanti da caixa" : "Carton Packing"}
                      </th>
                      <th className="py-1.5 px-2 border-r border-slate-900 text-center w-20">
                        {isPt ? "caixas" : "Cartons"}
                      </th>
                      <th className="py-1.5 px-2 text-center w-24">
                        {isPt ? "Unidades" : "Units"}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {medItems.map((it, idx) => (
                      <tr key={idx} className="border-b border-slate-400">
                        <td className="py-1.5 px-2 border-r border-slate-900 text-center font-mono font-bold">
                          {idx + 1}
                        </td>
                        <td className="py-1.5 px-2.5 border-r border-slate-900 font-bold text-slate-900">
                          {it.product_name}
                        </td>
                        <td className="py-1.5 px-2 border-r border-slate-900 text-center font-mono text-[11px] font-semibold">
                          {formatExpiryMonthYear(it.expiry_date)}
                        </td>
                        <td className="py-1.5 px-2 border-r border-slate-900 text-center font-mono font-semibold">
                          {it.carton_packing}
                        </td>
                        <td className="py-1.5 px-2 border-r border-slate-900 text-center font-mono font-bold">
                          {it.cartons_dispatched}
                        </td>
                        <td className="py-1.5 px-2 text-center font-mono font-bold text-slate-900">
                          {(it.dispatched_qty || 0).toLocaleString()}
                        </td>
                      </tr>
                    ))}

                    {/* Sub Total row */}
                    <tr className="bg-slate-100 border-t-2 border-b-2 border-slate-900 font-black">
                      <td colSpan="4" className="py-1.5 px-3 border-r border-slate-900 text-right text-rose-800">
                        Sub Total
                      </td>
                      <td className="py-1.5 px-2 border-r border-slate-900 text-center font-mono text-indigo-900">
                        {medCartons}
                      </td>
                      <td className="py-1.5 px-2 text-center font-mono text-slate-900">
                        {(viewTransferModal.total_units || 0).toLocaleString()}
                      </td>
                    </tr>

                    {/* Section 2: Gift / Substitution Articles (Artigos para substituição) */}
                    {giftItems.length > 0 && (
                      <>
                        <tr className="bg-amber-50/70 border-b border-slate-900">
                          <td className="py-1.5 px-2 border-r border-slate-900"></td>
                          <td colSpan="5" className="py-1.5 px-2.5 font-black text-slate-900">
                            {isPt ? "Artigos para substituição" : "Gift & Substitution Articles"}
                          </td>
                        </tr>
                        {giftItems.map((g, gIdx) => (
                          <tr key={`gift-${gIdx}`} className="border-b border-slate-400">
                            <td className="py-1.5 px-2 border-r border-slate-900 text-center font-mono font-bold">
                              {gIdx + 1}
                            </td>
                            <td className="py-1.5 px-2.5 border-r border-slate-900 font-bold text-slate-900">
                              {g.custom_item_name || g.product_name}
                            </td>
                            <td className="py-1.5 px-2 border-r border-slate-900 text-center text-slate-400">
                              —
                            </td>
                            <td className="py-1.5 px-2 border-r border-slate-900 text-center text-slate-400">
                              —
                            </td>
                            <td className="py-1.5 px-2 border-r border-slate-900 text-center font-mono font-bold">
                              {g.cartons_dispatched}
                            </td>
                            <td className="py-1.5 px-2 text-center text-slate-400">—</td>
                          </tr>
                        ))}
                      </>
                    )}

                    {/* Grand Total Row */}
                    <tr className="bg-slate-200/80 border-t-2 border-b-2 border-slate-900 font-black">
                      <td colSpan="4" className="py-2 px-3 border-r border-slate-900 text-left text-rose-900">
                        {isPt ? "Total das CAIXAS -------------->>>>>>>" : "Total CARTONS -------------->>>>>>>"}
                      </td>
                      <td className="py-2 px-2 border-r border-slate-900 text-center font-mono text-sm text-indigo-950">
                        {grandCartons}
                      </td>
                      <td className="py-2 px-2"></td>
                    </tr>
                  </tbody>
                </table>

                {/* Remarks Strip */}
                {viewTransferModal.notes && (
                  <div className="px-3 py-1.5 border-b border-slate-900 text-[11px] bg-slate-50">
                    <span className="font-bold">{isPt ? "Observações: " : "Remarks: "}</span>
                    <span>{viewTransferModal.notes}</span>
                  </div>
                )}

                {/* Clean Open Signature & Stamp Space (Entreguei / Assinatura / Recebi) */}
                <div className="grid grid-cols-3 gap-6 px-6 pt-5 pb-20 text-xs">
                  <div className="text-left font-bold text-slate-900">
                    {isPt ? "Entreguei" : "Handed Over By"}
                  </div>
                  <div className="text-center font-bold text-slate-900">
                    {isPt ? "Assinatura" : "Authorized Signature"}
                  </div>
                  <div className="text-right font-bold text-slate-900">
                    {isPt ? "Recebi" : "Received By"}
                  </div>
                </div>
              </div>
              </div>

              {/* Receipt Verification Audit Summary (Shown when APPROVED, excluded from paper print) */}
              {viewTransferModal.status === "APPROVED" && (
                <div className="no-print mt-4 p-4 rounded-xl border border-slate-200 bg-slate-50/80 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-black text-slate-900">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      <span>{t("shipments.approveModal.auditHeader", "Receiving Verification & Audit Comparison")}</span>
                      {viewTransferModal.verification_status === "DISCREPANCY" ? (
                        <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-300 text-[10px] font-black">
                          {t("shipments.approveModal.discrepancyPill", "Discrepancy")}
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-black">
                          {t("shipments.approveModal.matchedPill", "Verified Match")}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      {t("shipments.approveModal.verifiedByLabel", "Verified by:")}{" "}
                      <strong className="text-slate-800">{viewTransferModal.verified_by_name || "Supervisor"}</strong>{" "}
                      {viewTransferModal.verified_at ? `• ${viewTransferModal.verified_at.slice(0, 19)}` : ""}
                    </div>
                  </div>

                  {viewTransferModal.verification_notes && (
                    <div className="p-2.5 rounded-lg bg-white border border-slate-200 text-slate-700">
                      <span className="font-bold text-slate-900">{t("shipments.approveModal.approverComments", "Approver Comments:")} </span>
                      {viewTransferModal.verification_notes}
                    </div>
                  )}

                  <div className="overflow-x-auto border border-slate-200 rounded-lg bg-white">
                    <table className="w-full text-left text-[11px] border-collapse">
                      <thead>
                        <tr className="bg-slate-100 border-b border-slate-200 text-slate-600 font-bold uppercase text-[10px]">
                          <th className="py-2 px-3">{t("products.cols.name", "Product")}</th>
                          <th className="py-2 px-3 text-right">{t("shipments.approveModal.sentCol", "Sent (Ctn / Loose / Units)")}</th>
                          <th className="py-2 px-3 text-right">{t("shipments.approveModal.receivedCol", "Verified Received")}</th>
                          <th className="py-2 px-3 text-right">{t("common.variance", "Variance")}</th>
                          <th className="py-2 px-3 text-center">{t("common.status", "Status")}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {[...(viewTransferModal.items || []), ...(viewTransferModal.gift_items || [])].map((row, rIdx) => {
                          const sentUnits = parseInt(row.dispatched_qty, 10) || 0;
                          const recUnits = row.received_qty != null ? parseInt(row.received_qty, 10) : sentUnits;
                          const recCtns = row.received_cartons != null ? row.received_cartons : row.cartons_dispatched;
                          const recLoose = row.received_loose_qty != null ? row.received_loose_qty : (row.sent_loose_qty || 0);
                          const diff = row.variance_units != null ? row.variance_units : (recUnits - sentUnits);
                          return (
                            <tr key={rIdx}>
                              <td className="py-2 px-3 font-bold text-slate-900">
                                {row.product_name || row.custom_item_name}
                                {row.expiry_date && (
                                  <span className="ml-1.5 text-[10px] font-mono text-slate-500">
                                    (Exp {formatExpiryMonthYear(row.expiry_date)})
                                  </span>
                                )}
                              </td>
                              <td className="py-2 px-3 text-right font-mono text-slate-600">
                                {row.cartons_dispatched ?? 0} ctn / {row.sent_loose_qty ?? 0} loose ({sentUnits.toLocaleString()} un)
                              </td>
                              <td className="py-2 px-3 text-right font-mono font-bold text-indigo-800">
                                {recCtns ?? 0} ctn / {recLoose ?? 0} loose ({recUnits.toLocaleString()} un)
                              </td>
                              <td className={`py-2 px-3 text-right font-mono font-bold ${diff === 0 ? "text-emerald-700" : "text-rose-700"}`}>
                                {diff > 0 ? `+${diff}` : diff}
                              </td>
                              <td className="py-2 px-3 text-center">
                                {diff === 0 ? (
                                  <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                                    {t("shipments.approveModal.matchedPill", "Verified Match")}
                                  </span>
                                ) : diff < 0 ? (
                                  <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">
                                    {t("shipments.approveModal.shortagePill", "Shortage")}
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                                    {t("shipments.approveModal.surplusPill", "Surplus")}
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>,
          document.body
        );
      })()}

      {/* ================= MODAL 4: VIEW FULL ARRIVAL MANIFEST (READ-ONLY) ================= */}
      {viewArrivalModal && createPortal(
        <div
          onClick={() => setViewArrivalModal(null)}
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-4 z-[9990] overflow-y-auto"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bento-card max-w-4xl w-full p-4 sm:p-8 space-y-4 sm:space-y-5 my-auto bg-white shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <Ship className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2 flex-wrap">
                    <span>
                      {t("shipments.modalArrival.manifestHeader", "Shipment Arrival Manifest")} — {viewArrivalModal.shipment_number || viewArrivalModal.arrival_number}
                    </span>
                    {viewArrivalModal.is_edited && !viewArrivalModal.is_deleted && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                        {t("shipments.audit.editedBadge", "Edited")}
                      </span>
                    )}
                    {viewArrivalModal.is_deleted && (
                      <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">
                        {t("shipments.audit.deletedBadge", "Deleted")}
                      </span>
                    )}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {t("shipments.modalArrival.manifestSubtitle", "Full verification ledger with manifested cartons, received count, and shortage units.")}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewArrivalModal(null)}
                aria-label="Close"
                className="p-1.5 -mt-1 -mr-1 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Governance Trail Info (if Edited or Deleted) */}
            {(viewArrivalModal.is_edited || viewArrivalModal.is_deleted) && (
              <div
                className={`p-3 rounded-xl border text-xs space-y-1 ${
                  viewArrivalModal.is_deleted
                    ? "bg-rose-50 border-rose-200 text-rose-900"
                    : "bg-amber-50 border-amber-200 text-amber-900"
                }`}
              >
                {viewArrivalModal.is_edited && (
                  <div>
                    <span className="font-bold">{t("shipments.audit.lastEditedBy", "Last Audited Edit:")}</span>{" "}
                    {viewArrivalModal.edited_by_name || "Super Admin"} ({viewArrivalModal.edited_at?.slice(0, 16).replace("T", " ")}) —{" "}
                    <span className="italic">{viewArrivalModal.edit_reason}</span>
                  </div>
                )}
                {viewArrivalModal.is_deleted && (
                  <div>
                    <span className="font-bold">{t("shipments.audit.softDeletedBy", "Soft-Deleted & Reversed:")}</span>{" "}
                    {viewArrivalModal.deleted_by_name || "Super Admin"} ({viewArrivalModal.deleted_at?.slice(0, 16).replace("T", " ")}) —{" "}
                    <span className="italic">{viewArrivalModal.delete_reason}</span>
                  </div>
                )}
              </div>
            )}

            {/* Manifest Header Details */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-xs">
              <div>
                <span className="text-slate-500 font-bold block">{isPt ? "Data de Chegada:" : "Arrival Date:"}</span>
                <span className="font-mono font-bold text-slate-900">{viewArrivalModal.received_date}</span>
              </div>
              <div>
                <span className="text-slate-500 font-bold block">{isPt ? "Tamanho do Lote:" : "Lot Size:"}</span>
                <span className="font-bold text-slate-900">{viewArrivalModal.lot_size || "—"}</span>
              </div>
              <div>
                <span className="text-slate-500 font-bold block">{isPt ? "N.º da Fatura:" : "Invoice Number:"}</span>
                <span className="font-mono font-bold text-slate-900">{viewArrivalModal.invoice_number || "N/A"}</span>
              </div>
              <div>
                <span className="text-slate-500 font-bold block">{isPt ? "Modo e N.º:" : "Mode & Number:"}</span>
                <span className="font-mono font-bold text-indigo-700">
                  {formatFreightMode(viewArrivalModal.freight_type, viewArrivalModal.arrival_type)}: {viewArrivalModal.container_number}
                </span>
              </div>
              <div>
                <span className="text-slate-500 font-bold block">BL / AWB #:</span>
                <span className="font-mono font-bold text-slate-900">{viewArrivalModal.tracking_bl_number}</span>
              </div>
            </div>

            {/* Mobile Manifest Item Cards (< 768px) */}
            <div className="md:hidden space-y-2">
              {(viewArrivalModal.items || []).map((it, idx) => (
                <div key={`m-arr-it-${idx}`} className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-1.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-900 break-words">
                        {idx + 1}. {it.product_name}
                      </div>
                      <div className="text-[10px] font-mono text-slate-500">
                        {it.sku} • {it.packaging}/{isPt ? "cx" : "ctn"} • Bat: {it.batch_number || "—"} • Exp: {formatExpiryMonthYear(it.expiry_date)}
                      </div>
                    </div>
                    <span className="font-mono font-black text-emerald-700 shrink-0">
                      {it.units_received?.toLocaleString() || 0} u
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono pt-1 border-t border-slate-200/70">
                    <span>{isPt ? "Manifesto:" : "Manifest:"} {it.total_cartons} • {isPt ? "Receb:" : "Recv:"} <strong>{it.cartons_received} {isPt ? "cx" : "ctn"}</strong></span>
                    {(it.shortage_units || 0) > 0 ? (
                      <span className="text-rose-600 font-bold">-{it.shortage_units}</span>
                    ) : (it.surplus_units || 0) > 0 ? (
                      <span className="text-emerald-600 font-bold">+{it.surplus_units}</span>
                    ) : (
                      <span className="text-slate-400">{isPt ? "0 dif." : "0 var"}</span>
                    )}
                  </div>
                  {it.remarks && <div className="text-[10px] text-slate-600">{it.remarks}</div>}
                </div>
              ))}
            </div>

            {/* Manifest Items Table (>= 768px) */}
            <div className="hidden md:block border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 text-slate-700 font-bold text-[11px] uppercase">
                  <tr>
                    <th className="py-2.5 px-3">{isPt ? "N.º" : "Sr"}</th>
                    <th className="py-2.5 px-3">{t("products.cols.name", "Product Name")}</th>
                    <th className="py-2.5 px-3 text-center">{t("products.cols.packaging", "Packaging")}</th>
                    <th className="py-2.5 px-3 text-right">{t("common.cartons", "Manifest Ctns")}</th>
                    <th className="py-2.5 px-3 text-right">{t("shipments.modalArrival.recvCtns", "Received Ctns")}</th>
                    <th className="py-2.5 px-3 text-right">{t("shipments.colsArrivals.receivedUnits", "Received Units")}</th>
                    <th className="py-2.5 px-3 text-right text-slate-700">{t("shipments.colsArrivals.shortageSurplus", "Shortage / Surplus")}</th>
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
                      <td className="py-2 px-3 text-center font-mono text-slate-600">{it.packaging} / {isPt ? "cx" : "ctn"}</td>
                      <td className="py-2 px-3 text-right font-mono text-slate-700">{it.total_cartons}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-emerald-700">
                        {it.cartons_received}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-emerald-700">
                        {it.units_received?.toLocaleString() || 0}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-bold">
                        {(it.shortage_units || 0) > 0 ? (
                          <span className="text-rose-600">-{it.shortage_units.toLocaleString()}</span>
                        ) : (it.surplus_units || 0) > 0 ? (
                          <span className="text-emerald-600">+{it.surplus_units.toLocaleString()}</span>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-700">{it.batch_number || "—"}</td>
                      <td className="py-2 px-3 font-mono text-slate-600">{formatExpiryMonthYear(it.expiry_date)}</td>
                      <td className="py-2 px-3 text-slate-600">{it.remarks || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Footer Summary */}
            <div className="bg-slate-100 p-3 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-800">
              <div>
                {isPt ? "Total Descarregado:" : "Total Unloaded:"}{" "}
                <span className="text-emerald-700">
                  {viewArrivalModal.total_units?.toLocaleString() || 0} {isPt ? "Unidades" : "Units"} ({viewArrivalModal.total_cartons || 0} {isPt ? "Caixas" : "Cartons"})
                </span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <span>{t("shipments.modalArrival.netVarianceLabel", "Net Variance:")}</span>
                {(() => {
                  const netVar =
                    viewArrivalModal.net_variance_units !== undefined
                      ? viewArrivalModal.net_variance_units
                      : (viewArrivalModal.total_surplus_units || 0) - (viewArrivalModal.total_shortage_units || 0);
                  return (
                    <span
                      className={`font-black ${
                        netVar < 0 ? "text-rose-600" : netVar > 0 ? "text-emerald-700" : "text-slate-700"
                      }`}
                    >
                      {netVar < 0
                        ? `${netVar.toLocaleString()} ${t("common.units", "Units")}`
                        : netVar > 0
                        ? `+${netVar.toLocaleString()} ${t("shipments.modalArrival.surplusTag", "Surplus")}`
                        : `0 ${t("common.units", "Units")}`}
                    </span>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ================= MODAL 4B: SUPER ADMIN SOFT-DELETE CONFIRMATION & IMPACT CHECK ================= */}
      {deleteArrivalModal && createPortal(
        <div
          onClick={() => setDeleteArrivalModal(null)}
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-4 z-[9990] overflow-y-auto"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bento-card max-w-lg w-full p-6 space-y-4 my-auto bg-white shadow-2xl border-rose-200"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
                  <Trash2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-slate-900">
                    {t("shipments.audit.deleteTitle", "Soft-Delete Shipment Arrival")} ({deleteArrivalModal.shipment_number})
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {t(
                      "shipments.audit.deleteSubtitle",
                      "Keeps row archived as DELETED for audit continuity and reverses all received stock entries."
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDeleteArrivalModal(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmDeleteArrival} className="space-y-3 text-xs">
              {deleteImpact?.is_finalized_session && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 space-y-2">
                  <div className="flex items-start gap-2 text-rose-800 font-semibold">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                    <span>
                      {t(
                        "shipments.audit.finalizedWarningDelete",
                        `Notice: Daily Book Stock for ${deleteImpact.received_date} is FINALIZED. Deleting this arrival will reverse Arrivals stock and recalculate Book Stock / Difference columns.`
                      )}
                    </span>
                  </div>
                  <label className="flex items-center gap-2 font-bold text-rose-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmFinalizedOverride}
                      onChange={(e) => setConfirmFinalizedOverride(e.target.checked)}
                      className="rounded border-rose-300 text-rose-600"
                    />
                    <span>{t("shipments.audit.confirmOverrideCheck", "I confirm Super-Admin override to recalculate finalized Daily Book Stock")}</span>
                  </label>
                </div>
              )}

              {deleteImpact?.outflow_warnings?.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 text-amber-700" />
                    <span>{t("shipments.audit.downstreamNotice", "Downstream Stock Notice:")}</span>
                  </div>
                  <ul className="list-disc pl-4 text-[11px]">
                    {deleteImpact.outflow_warnings.map((w, i) => (
                      <li key={i}>
                        {w.product_name} ({w.sku}):{" "}
                        {isPt
                          ? `restante após remoção: ${w.remaining_arrivals_after} < consumo registado: ${w.consumed_units} (chegada: ${w.arrival_units})`
                          : `remaining arrivals after: ${w.remaining_arrivals_after} < consumed outflow: ${w.consumed_units} (arrival: ${w.arrival_units})`}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div>
                <label className="block text-slate-800 font-bold mb-1">
                  {t("shipments.audit.deleteReasonField", "Deletion Reason (Mandatory Audit Trail)")} <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={3}
                  required
                  minLength={3}
                  placeholder={t("shipments.audit.deleteReasonPlaceholder", "e.g. Duplicate manifest entry created by mistake")}
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs font-medium"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setDeleteArrivalModal(null)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  {t("common.cancel", "Cancel")}
                </button>
                <button
                  type="submit"
                  disabled={deletingArrival}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5 disabled:opacity-60"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>
                    {deletingArrival
                      ? t("common.deleting", "Reversing...")
                      : t("shipments.audit.confirmDeleteBtn", "Soft-Delete & Reverse Stock")}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* ================= MODAL 4C: READ-ONLY INTER-WAREHOUSE TRANSFER APPROVAL REVIEW ================= */}
      {reviewTransferModal && createPortal(
        <div
          onClick={() => !approvingTransfer && setReviewTransferModal(null)}
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-4 z-[9990] overflow-y-auto"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bento-card max-w-5xl w-full p-5 sm:p-6 space-y-4 shadow-2xl my-auto max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-black text-slate-900 flex items-center gap-2 flex-wrap">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>{t("shipments.approveModal.title", "Review & Approve Inter-Warehouse Receipt")}</span>
                  <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 font-mono text-xs">
                    {reviewTransferModal.transfer_number}
                  </span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t("shipments.approveModal.subtitle", "Read-only inspection of dispatched items prior to confirming physical receipt into warehouse stock.")}
                </p>
              </div>
              <button
                type="button"
                disabled={approvingTransfer}
                onClick={() => setReviewTransferModal(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Metadata Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
              <div>
                <div className="text-[10px] font-bold text-slate-400 uppercase">{t("shipments.colsTransfers.route", "Route")}</div>
                <div className="font-bold text-slate-900 mt-0.5 flex items-center gap-1">
                  <span>{(reviewTransferModal.from_warehouse_name || "").split("(")[0].trim()}</span>
                  <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                  <span className="text-indigo-700">{(reviewTransferModal.to_warehouse_name || "").split("(")[0].trim()}</span>
                </div>
              </div>
              <div>
                <div className="text-[10px] font-bold text-slate-400 uppercase">{t("shipments.modalTransfer.transferDate", "Transfer Date")}</div>
                <div className="font-mono font-bold text-slate-900 mt-0.5">{reviewTransferModal.transfer_date || "—"}</div>
              </div>
              <div>
                <div className="text-[10px] font-bold text-slate-400 uppercase">{t("shipments.modalTransfer.lotSize", "Lot Size")}</div>
                <div className="font-mono text-slate-800 mt-0.5">{reviewTransferModal.lot_size || "—"}</div>
              </div>
              <div>
                <div className="text-[10px] font-bold text-slate-400 uppercase">{t("shipments.colsTransfers.driverVehicle", "Driver & Plate")}</div>
                <div className="text-slate-800 font-semibold mt-0.5">
                  {reviewTransferModal.driver_name || "—"} •{" "}
                  <span className="font-mono text-slate-600">{reviewTransferModal.vehicle_plate || "—"}</span>
                </div>
              </div>
              <div className="col-span-2">
                <div className="text-[10px] font-bold text-slate-400 uppercase">{t("common.remarks", "Remarks / Notes")}</div>
                <div className="text-slate-700 mt-0.5">{reviewTransferModal.notes || "—"}</div>
              </div>
            </div>

            {/* Mobile Verification Cards (< 768px) */}
            <div className="md:hidden space-y-2.5">
              {[
                ...(reviewTransferModal.items || []).map((it) => ({ ...it, _isGift: false })),
                ...(reviewTransferModal.gift_items || []).map((g) => ({ ...g, _isGift: true })),
              ].map((row, idx) => {
                const inp = verifyItemInputs[row.id] || { received_cartons: "", received_loose_qty: "" };
                const hasInputs = inp.received_cartons !== "" || inp.received_loose_qty !== "";
                const rc = inp.received_cartons === "" ? 0 : (parseInt(inp.received_cartons, 10) || 0);
                const rl = inp.received_loose_qty === "" ? 0 : (parseInt(inp.received_loose_qty, 10) || 0);
                const pack = Math.max(1, parseInt(row.carton_packing, 10) || 1);
                const recUnits = row._isGift ? rc + rl : rc * pack + rl;
                const sentUnits = parseInt(row.dispatched_qty, 10) || 0;
                const diff = recUnits - sentUnits;
                return (
                  <div key={`m-ver-${row.id || idx}`} className="p-3 rounded-xl border border-slate-200 bg-white space-y-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-slate-900">
                          {idx + 1}. {row.product_name || row.custom_item_name || "Item"}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500">
                          {row._isGift ? t("shipments.approveModal.itemTypeGift", "Gift Article") : `${pack}/ctn • Exp ${formatExpiryMonthYear(row.expiry_date)}`}
                        </div>
                      </div>
                      {!hasInputs ? (
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200 text-[10px] font-bold shrink-0">
                          {t("shipments.approveModal.pendingCheckPill", "Enter Count")}
                        </span>
                      ) : diff === 0 ? (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-black shrink-0">
                          {t("shipments.approveModal.matchedPill", "Verified Match")}
                        </span>
                      ) : diff < 0 ? (
                        <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-black shrink-0">
                          {diff}
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-black shrink-0">
                          +{diff}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-slate-600">
                      {t("shipments.approveModal.sentCol", "Sent")}: <strong>{row.cartons_dispatched ?? 0} ctn • {row.sent_loose_qty ?? 0} loose ({sentUnits.toLocaleString()} un)</strong>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                          {t("shipments.approveModal.verifiedCartonsCol", "Verified Ctns *")}
                        </label>
                        <input
                          type="number"
                          min="0"
                          placeholder="Ctn"
                          value={inp.received_cartons}
                          onChange={(e) =>
                            setVerifyItemInputs((prev) => ({
                              ...prev,
                              [row.id]: {
                                ...(prev[row.id] || { received_cartons: "", received_loose_qty: "" }),
                                received_cartons: e.target.value,
                              },
                            }))
                          }
                          className="w-full px-2.5 py-2 border border-indigo-200 rounded-lg text-center font-mono font-bold bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                          {t("shipments.approveModal.verifiedLooseCol", "Verified Loose *")}
                        </label>
                        <input
                          type="number"
                          min="0"
                          placeholder="Loose"
                          value={inp.received_loose_qty}
                          onChange={(e) =>
                            setVerifyItemInputs((prev) => ({
                              ...prev,
                              [row.id]: {
                                ...(prev[row.id] || { received_cartons: "", received_loose_qty: "" }),
                                received_loose_qty: e.target.value,
                              },
                            }))
                          }
                          className="w-full px-2.5 py-2 border border-indigo-200 rounded-lg text-center font-mono font-bold bg-white"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Line Items Verification Table (Sent vs. Approver Physical Count, >= 768px) */}
            <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-200 text-slate-600 font-bold uppercase text-[10px]">
                    <th className="py-2 px-3 w-8 text-center">#</th>
                    <th className="py-2 px-3">{t("products.cols.name", "Product / Item")}</th>
                    <th className="py-2 px-3 text-center">{t("shipments.modalTransfer.expiryCol", "Expiry")}</th>
                    <th className="py-2 px-3 text-right">{t("shipments.approveModal.sentCol", "Sent (Manifest)")}</th>
                    <th className="py-2 px-3 text-center">{t("shipments.approveModal.verifiedCartonsCol", "Verified Ctns *")}</th>
                    <th className="py-2 px-3 text-center">{t("shipments.approveModal.verifiedLooseCol", "Verified Loose *")}</th>
                    <th className="py-2 px-3 text-center">{t("shipments.approveModal.statusCol", "Match Check")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {[
                    ...(reviewTransferModal.items || []).map((it) => ({ ...it, _isGift: false })),
                    ...(reviewTransferModal.gift_items || []).map((g) => ({ ...g, _isGift: true })),
                  ].map((row, idx) => {
                    const inp = verifyItemInputs[row.id] || { received_cartons: "", received_loose_qty: "" };
                    const hasInputs = inp.received_cartons !== "" || inp.received_loose_qty !== "";
                    const rc = inp.received_cartons === "" ? 0 : (parseInt(inp.received_cartons, 10) || 0);
                    const rl = inp.received_loose_qty === "" ? 0 : (parseInt(inp.received_loose_qty, 10) || 0);
                    const pack = Math.max(1, parseInt(row.carton_packing, 10) || 1);
                    const recUnits = row._isGift ? rc + rl : rc * pack + rl;
                    const sentUnits = parseInt(row.dispatched_qty, 10) || 0;
                    const diff = recUnits - sentUnits;
                    return (
                      <tr key={row.id || idx} className="hover:bg-slate-50/50">
                        <td className="py-2 px-3 text-center font-mono text-slate-400">{idx + 1}</td>
                        <td className="py-2 px-3">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-slate-900">
                              {row.product_name || row.custom_item_name || "Item"}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${
                                row._isGift
                                  ? "bg-amber-50 text-amber-800 border-amber-200"
                                  : "bg-indigo-50 text-indigo-700 border-indigo-200"
                              }`}
                            >
                              {row._isGift
                                ? t("shipments.approveModal.itemTypeGift", "Gift Article")
                                : `${pack}/ctn`}
                            </span>
                          </div>
                        </td>
                        <td className="py-2 px-3 text-center font-mono text-[11px] font-semibold text-slate-700">
                          {row._isGift ? "—" : formatExpiryMonthYear(row.expiry_date)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono text-slate-700">
                          <div className="font-bold">{row.cartons_dispatched ?? 0} ctn • {row.sent_loose_qty ?? 0} loose</div>
                          <div className="text-[10px] text-slate-400">({sentUnits.toLocaleString()} un)</div>
                        </td>
                        <td className="py-2 px-3 text-center">
                          <input
                            type="number"
                            min="0"
                            placeholder="Ctn"
                            value={inp.received_cartons}
                            onChange={(e) =>
                              setVerifyItemInputs((prev) => ({
                                ...prev,
                                [row.id]: {
                                  ...(prev[row.id] || { received_cartons: "", received_loose_qty: "" }),
                                  received_cartons: e.target.value,
                                },
                              }))
                            }
                            className="w-20 px-2 py-1 border border-indigo-200 rounded-lg text-center font-mono font-bold bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                          />
                        </td>
                        <td className="py-2 px-3 text-center">
                          <input
                            type="number"
                            min="0"
                            placeholder="Loose"
                            value={inp.received_loose_qty}
                            onChange={(e) =>
                              setVerifyItemInputs((prev) => ({
                                ...prev,
                                [row.id]: {
                                  ...(prev[row.id] || { received_cartons: "", received_loose_qty: "" }),
                                  received_loose_qty: e.target.value,
                                },
                              }))
                            }
                            className="w-20 px-2 py-1 border border-indigo-200 rounded-lg text-center font-mono font-bold bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                          />
                        </td>
                        <td className="py-2 px-3 text-center">
                          {!hasInputs ? (
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200 text-[10px] font-bold">
                              {t("shipments.approveModal.pendingCheckPill", "Enter Count")}
                            </span>
                          ) : diff === 0 ? (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-black">
                              {t("shipments.approveModal.matchedPill", "Verified Match")}
                            </span>
                          ) : diff < 0 ? (
                            <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-black">
                              {t("shipments.approveModal.shortagePill", "Shortage")} ({diff})
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-black">
                              {t("shipments.approveModal.surplusPill", "Surplus")} (+{diff})
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Approver Comments */}
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                {t("shipments.approveModal.approverComments", "Approver Verification Comments")}
                {Object.keys(verifyItemInputs).some((idKey) => {
                  const allRows = [...(reviewTransferModal.items || []), ...(reviewTransferModal.gift_items || [])];
                  const row = allRows.find((r) => String(r.id) === String(idKey));
                  const inp = verifyItemInputs[idKey];
                  if (!row || !inp || (inp.received_cartons === "" && inp.received_loose_qty === "")) return false;
                  const pack = Math.max(1, parseInt(row.carton_packing, 10) || 1);
                  const isGift = (row.item_category || "").toUpperCase() === "GIFT_ARTICLE";
                  const rcVal = inp.received_cartons === "" ? 0 : (parseInt(inp.received_cartons, 10) || 0);
                  const rlVal = inp.received_loose_qty === "" ? 0 : (parseInt(inp.received_loose_qty, 10) || 0);
                  const recU = isGift ? rcVal + rlVal : rcVal * pack + rlVal;
                  return recU !== (parseInt(row.dispatched_qty, 10) || 0);
                }) && <span className="text-rose-500 ml-1">*</span>}
              </label>
              <textarea
                rows={2}
                value={verifyNotes}
                onChange={(e) => setVerifyNotes(e.target.value)}
                placeholder={t(
                  "shipments.approveModal.commentsPlaceholder",
                  "Record physical inspection remarks, damaged/missing cartons, or batch confirmation..."
                )}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>

            {/* Totals + Notice */}
            <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <span className="text-emerald-900 font-semibold">
                {t("shipments.approveModal.verifyNotice", "Approving confirms receipt of verified quantities above and credits them to your warehouse stock.")}
              </span>
              <span className="font-mono font-black text-emerald-800 shrink-0">
                Sent: {(reviewTransferModal.total_cartons || 0).toLocaleString()} {isPt ? "cxs" : "ctns"} •{" "}
                {(reviewTransferModal.total_units || 0).toLocaleString()} {t("common.units", "units")}
              </span>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={approvingTransfer}
                onClick={() => setReviewTransferModal(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                {t("common.cancel", "Cancel")}
              </button>
              <button
                type="button"
                disabled={approvingTransfer}
                onClick={() => handleConfirmApproveTransfer(reviewTransferModal.id)}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5 disabled:opacity-60"
              >
                <Check className="w-3.5 h-3.5" />
                <span>
                  {approvingTransfer
                    ? t("shipments.approveModal.approvingBtn", "Verifying & Approving...")
                    : t("shipments.approveModal.confirmBtn", "Verify & Approve Receipt")}
                </span>
              </button>
            </div>
          </div>
        </div>,
        document.body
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
