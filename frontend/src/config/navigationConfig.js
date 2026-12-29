import {
  LayoutDashboard,
  Boxes,
  FileSpreadsheet,
  Ship,
  Globe,
  ShieldCheck,
  ListFilter,
  Terminal,
  ShieldAlert,
  ClipboardCheck,
  Database,
  FileBarChart2,
  Mail,
} from "lucide-react";

/**
 * Single source of truth for module tiles, role visibility, and quick-switcher navigation.
 */
export function getVisibleNavSections(user, t) {
  const roleCode = user?.role?.code;
  const isSuperAdmin = roleCode === "SUPER_ADMIN";
  const isHQ = roleCode === "HQ_ADMIN" || isSuperAdmin;
  const isSupervisor = roleCode === "SUPERVISOR" || isSuperAdmin;
  const isCarton = roleCode === "CARTON_STAFF" || isSupervisor;
  const isLoose = roleCode === "LOOSE_STAFF" || isSupervisor;
  const isDisplay = roleCode === "DISPLAY_STAFF" || isSupervisor;
  const isCountingStaffOnly = ["CARTON_STAFF", "LOOSE_STAFF", "DISPLAY_STAFF"].includes(roleCode);

  const sections = [
    {
      id: "operations",
      title: t("nav.operationsDashboards", "OPERATIONS & INVENTORY"),
      items: [
        {
          id: "dashboard",
          label: t("nav.overview", "Executive Dashboard"),
          description: t("nav.overviewDesc", "KPI summary, stock health, discrepancies & live floor stream"),
          icon: LayoutDashboard,
          tone: "indigo",
          visible: !isCountingStaffOnly,
        },
        {
          id: "counting",
          label: t("nav.floorCounting", "Floor Counting"),
          description: t("nav.floorCountingDesc", "Carton, loose unit & display stock counting terminal"),
          icon: Boxes,
          tone: "violet",
          visible: isCarton || isLoose || isDisplay,
        },
        {
          id: "reconciliation",
          label: t("nav.dailyApprox", "Daily Book Stock"),
          description: t("nav.dailyApproxDesc", "Daily opening, arrivals, transfers, sales sync & FEFO"),
          icon: FileSpreadsheet,
          tone: "blue",
          visible: isSupervisor || isHQ,
        },
        {
          id: "monthly_inventory",
          label: t("nav.monthlyInventory", "Monthly Inventory"),
          description: t("nav.monthlyInventoryDesc", "Monthly physical cycle control, 16-column audit & sales"),
          icon: ClipboardCheck,
          tone: "emerald",
          visible: isSupervisor || isHQ,
        },
        {
          id: "shipments",
          label: t("nav.arrivalsTransfers", "Arrivals & Transfers"),
          description: t("nav.arrivalsTransfersDesc", "Sea/Air GRN receiving and inter-warehouse transfers"),
          icon: Ship,
          tone: "sky",
          visible: isSupervisor || isHQ,
        },
      ],
    },
    {
      id: "reports",
      title: t("nav.reportsQuality", "REPORTS & EXECUTIVE"),
      items: [
        {
          id: "reports",
          label: t("nav.reports", "Warehouse Reports"),
          description: t("nav.reportsDesc", "Physical Monthly, Net Monthly, Monthly Sales & Stock Summary"),
          icon: FileBarChart2,
          tone: "teal",
          visible: isSupervisor || isHQ,
        },
        {
          id: "alerts",
          label: t("nav.differencesExpiry", "Differences & Expiry"),
          description: t("nav.differencesExpiryDesc", "Stock variance alerts and near-expiry FEFO monitoring"),
          icon: ShieldAlert,
          tone: "amber",
          visible: isSupervisor || isHQ,
        },
        {
          id: "hq",
          label: t("nav.hqMasterAngola", "HQ Master Angola Stock"),
          description: t("nav.hqMasterAngolaDesc", "National consolidated stock & cross-warehouse executive view"),
          icon: Globe,
          tone: "cyan",
          visible: isHQ,
        },
      ],
    },
    {
      id: "system",
      title: t("nav.catalogSystem", "CATALOG & SYSTEM ADMIN"),
      items: [
        {
          id: "products",
          label: t("nav.productCatalog", "Product Catalog"),
          description: t("nav.productCatalogDesc", "Medicines, promo articles, pack ratios & warehouse aliases"),
          icon: Boxes,
          tone: "slate",
          visible: isSupervisor || isHQ,
        },
        {
          id: "opening_stock",
          label: t("nav.openingStock", "Initial Opening Stock"),
          description: t("nav.openingStockDesc", "Seed initial warehouse balances & opening FEFO batches"),
          icon: Database,
          tone: "purple",
          visible: isSuperAdmin,
        },
        {
          id: "roles",
          label: t("nav.rolesAuth", "Roles & Authorization"),
          description: t("nav.rolesAuthDesc", "Users, roles, tile access & granular RBAC permissions"),
          icon: ShieldCheck,
          tone: "rose",
          visible: isSuperAdmin,
        },
        {
          id: "email_config",
          label: t("nav.emailConfig", "SMTP & Email Center"),
          description: t("nav.emailConfigDesc", "Scheduled reports, alerts, rich drafts & delivery audit logs"),
          icon: Mail,
          tone: "indigo",
          visible: isSuperAdmin,
        },
        {
          id: "lookups",
          label: t("nav.masterDropdowns", "Master Dropdowns"),
          description: t("nav.masterDropdownsDesc", "Manage therapeutic classes, UOMs & system lookup lists"),
          icon: ListFilter,
          tone: "emerald",
          visible: isSuperAdmin,
        },
        {
          id: "logs",
          label: t("nav.apiLogs", "API Observability Logs"),
          description: t("nav.apiLogsDesc", "Request ID tracing, latencies & backend error inspection"),
          icon: Terminal,
          tone: "slate",
          visible: isSuperAdmin,
        },
      ],
    },
  ];

  return sections
    .map((sec) => ({
      ...sec,
      items: sec.items.filter((it) => it.visible),
    }))
    .filter((sec) => sec.items.length > 0);
}

export function findNavItemById(user, t, viewId) {
  const sections = getVisibleNavSections(user, t);
  for (const sec of sections) {
    const found = sec.items.find((it) => it.id === viewId);
    if (found) return found;
  }
  return null;
}
