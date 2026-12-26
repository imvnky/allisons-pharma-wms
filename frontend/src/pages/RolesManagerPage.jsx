import React, { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { useDialog } from "../context/DialogContext";
import { apiRequest } from "../services/api";
import PortalSelect from "../components/PortalSelect";
import {
  ShieldCheck,
  Users,
  Edit3,
  KeyRound,
  Plus,
  Check,
  Clock,
  List,
  Lock,
  X,
  Layers,
  Sparkles,
  Shield,
  Power,
  RefreshCw,
  Copy,
  Mail,
  UserCog
} from "lucide-react";

export default function RolesManagerPage() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const { toast, showConfirm } = useDialog();
  const [tab, setTab] = useState("tiles"); // 'tiles' | 'users'
  const [tilesData, setTilesData] = useState([]);
  const [availableRoles, setAvailableRoles] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [usersList, setUsersList] = useState([]);

  // Drawer / Modal state for editing tile's permissions
  const [selectedTile, setSelectedTile] = useState(null);
  const [selectedRoleIds, setSelectedRoleIds] = useState([]);

  // User Management Modals
  const [addUserModal, setAddUserModal] = useState(false);
  const [editUserModal, setEditUserModal] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [editFullName, setEditFullName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editRoleId, setEditRoleId] = useState(3);
  const [editWarehouseId, setEditWarehouseId] = useState("");

  const [resetPassModal, setResetPassModal] = useState(false);
  const [activeUserToReset, setActiveUserToReset] = useState(null);
  const [newPassword, setNewPassword] = useState("");
  const [forceChangeOnLogin, setForceChangeOnLogin] = useState(true);
  const [resetReason, setResetReason] = useState("");
  const [copiedTempPwd, setCopiedTempPwd] = useState(false);

  // New User Form State
  const [newUsername, setNewUsername] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newFullName, setNewFullName] = useState("");
  const [newUserRole, setNewUserRole] = useState(3);
  const [newUserWarehouse, setNewUserWarehouse] = useState(1);
  const [newUserPassword, setNewUserPassword] = useState("");
  const [expiryRules, setExpiryRules] = useState({ mandatory_expiry_carton: true, mandatory_expiry_loose: true });
  const [savingRules, setSavingRules] = useState(false);

  useEffect(() => {
    loadData();
  }, [tab]);

  function loadData() {
    apiRequest("/admin/tiles")
      .then((data) => {
        setTilesData(data.tiles || []);
        setAvailableRoles(data.available_roles || []);
      })
      .catch(console.log);

    apiRequest("/admin/warehouses")
      .then((whs) => {
        const list = whs || [];
        setWarehouses(list);
        if (list.length > 0 && !list.some((w) => String(w.id) === String(newUserWarehouse))) {
          setNewUserWarehouse(list[0].id);
        }
      })
      .catch(console.log);

    apiRequest("/admin/users")
      .then((u) => setUsersList(u || []))
      .catch(console.log);

    apiRequest("/admin/counting-expiry-rules")
      .then((r) => setExpiryRules(r || { mandatory_expiry_carton: true, mandatory_expiry_loose: true }))
      .catch(() => {});
  }

  function isNationalRole(roleId) {
    const r = availableRoles.find((item) => String(item.id) === String(roleId));
    return r?.code === "SUPER_ADMIN" || r?.code === "HQ_ADMIN";
  }

  function isCountingRole(roleId) {
    const r = availableRoles.find((item) => String(item.id) === String(roleId));
    return ["CARTON_STAFF", "LOOSE_STAFF", "DISPLAY_STAFF"].includes(r?.code);
  }

  function generateStrongTempPassword() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789@#$";
    const arr = new Uint32Array(10);
    window.crypto.getRandomValues(arr);
    const pwd = Array.from(arr, (v) => chars[v % chars.length]).join("");
    setNewPassword(pwd);
    setCopiedTempPwd(false);
  }

  function copyEmergencyPassword() {
    if (!newPassword) return;
    navigator.clipboard.writeText(newPassword);
    setCopiedTempPwd(true);
    setTimeout(() => setCopiedTempPwd(false), 2000);
  }

  function openAddUserModal() {
    setNewUsername("");
    setNewEmail("");
    setNewFullName("");
    setNewUserPassword("");
    if (availableRoles.length > 0 && !availableRoles.some((r) => String(r.id) === String(newUserRole))) {
      setNewUserRole(availableRoles[0].id);
    }
    if (warehouses.length > 0 && !isNationalRole(newUserRole)) {
      setNewUserWarehouse(String(warehouses[0].id));
    }
    setAddUserModal(true);
  }

  function openEditUserModal(u) {
    setEditingUser(u);
    setEditFullName(u.full_name || "");
    setEditEmail(u.email || "");
    setEditRoleId(u.role?.id || "");
    setEditWarehouseId(u.warehouse?.id ? String(u.warehouse.id) : "");
    setEditUserModal(true);
  }

  async function handleUpdateUser(e) {
    e.preventDefault();
    if (!editingUser) return;
    try {
      const national = isNationalRole(editRoleId);
      const counting = isCountingRole(editRoleId);
      const parsedWh = editWarehouseId ? parseInt(editWarehouseId, 10) : null;
      if (!national && !parsedWh) {
        toast.error(t("roles.selectWarehouseReq", "Please select a Warehouse Scope for this role."));
        return;
      }
      await apiRequest(`/admin/users/${editingUser.id}`, "PUT", {
        full_name: editFullName.trim() || (counting ? editingUser.username : ""),
        email: editEmail.trim() || null,
        role_id: parseInt(editRoleId, 10),
        warehouse_id: national ? parsedWh : parsedWh,
      });
      setEditUserModal(false);
      setEditingUser(null);
      loadData();
    } catch (err) {
      toast.error(`${t("roles.updateUserError", "Error updating user:")} ${err.message}`);
    }
  }

  async function handleToggleUserStatus(u) {
    const nextActive = !u.is_active;
    const msg = nextActive
      ? t("roles.enableUserConfirm", `Re-enable access for '${u.full_name}' (${u.username})?`, {
          name: u.full_name,
          username: u.username,
        })
      : t(
          "roles.disableUserConfirm",
          `Disable access for '${u.full_name}' (${u.username})? Active sessions will be logged out immediately and historical audit records remain intact.`,
          { name: u.full_name, username: u.username }
        );
    let reason = "";
    if (nextActive) {
      const ok = await showConfirm({
        title: t("roles.enableUserTitle", "Enable User Account"),
        message: msg,
        tone: "success",
        confirmLabel: t("roles.enableBtn", "Enable"),
      });
      if (!ok) return;
    } else {
      const res = await showConfirm({
        title: t("roles.disableUserTitle", "Disable User Account"),
        message: msg,
        tone: "danger",
        confirmLabel: t("roles.disableBtn", "Disable"),
        withInput: true,
        inputLabel: t("roles.reasonOptional", "Audit Reason (Optional)"),
        inputPlaceholder: t("roles.disableReasonPlaceholder", "e.g. Staff resigned or role reassigned"),
      });
      if (!res?.confirmed) return;
      reason = res.value || "";
    }
    try {
      await apiRequest(`/admin/users/${u.id}/status`, "PATCH", {
        is_active: nextActive,
        reason,
      });
      toast.success(
        nextActive
          ? t("roles.userEnabledToast", `User '${u.username}' enabled.`, { username: u.username })
          : t("roles.userDisabledToast", `User '${u.username}' disabled.`, { username: u.username })
      );
      loadData();
    } catch (err) {
      toast.error(`${t("roles.userStatusError", "Error updating user status:")} ${err.message}`);
    }
  }

  async function handleToggleExpiryRule(key) {
    if (savingRules) return;
    const nextVal = !expiryRules[key];
    setSavingRules(true);
    try {
      const updated = await apiRequest("/admin/counting-expiry-rules", "PUT", { [key]: nextVal });
      setExpiryRules(updated);
      toast.success(t("roles.expiryRuleUpdated", "Mandatory expiry governance rule updated."));
    } catch (err) {
      toast.error(`${t("roles.expiryRuleError", "Error updating expiry governance setting:")} ${err.message}`);
    } finally {
      setSavingRules(false);
    }
  }

  function handleOpenDrawer(tile) {
    setSelectedTile(tile);
    setSelectedRoleIds(tile.assigned_role_ids || []);
  }

  function toggleRole(roleId) {
    if (selectedRoleIds.includes(roleId)) {
      setSelectedRoleIds(selectedRoleIds.filter((id) => id !== roleId));
    } else {
      setSelectedRoleIds([...selectedRoleIds, roleId]);
    }
  }

  async function handleSaveTilePermissions() {
    if (!selectedTile) return;
    try {
      await apiRequest(`/admin/tiles/${selectedTile.id}/permissions`, "PUT", selectedRoleIds);
      toast.success(
        t("roles.permissionsSaved", `Updated permissions for "${selectedTile.title}" successfully!`, {
          title: selectedTile.title,
        })
      );
      setSelectedTile(null);
      loadData();
    } catch (err) {
      toast.error(`${t("roles.permissionsSaveError", "Error saving permissions:")} ${err.message}`);
    }
  }

  async function handleCreateUser(e) {
    e.preventDefault();
    if (newUserPassword.trim().length < 6) {
      toast.error(t("roles.minPasswordCreateError", "Initial password must be at least 6 characters."));
      return;
    }
    try {
      const national = isNationalRole(newUserRole);
      const counting = isCountingRole(newUserRole);
      const parsedWh = newUserWarehouse ? parseInt(newUserWarehouse, 10) : null;
      if (!national && !parsedWh) {
        toast.error(t("roles.selectWarehouseReq", "Please select a Warehouse Scope for this role."));
        return;
      }
      await apiRequest("/admin/users", "POST", {
        username: newUsername.trim(),
        email: newEmail.trim() || null,
        full_name: newFullName.trim() || (counting ? newUsername.trim() : ""),
        password: newUserPassword,
        role_id: parseInt(newUserRole, 10),
        warehouse_id: national && !parsedWh ? null : parsedWh,
      });
      toast.success(t("roles.userCreatedToast", `User ${newUsername} created successfully!`, { username: newUsername }));
      setAddUserModal(false);
      setNewUsername("");
      setNewEmail("");
      setNewFullName("");
      setNewUserPassword("");
      loadData();
    } catch (err) {
      toast.error(`${t("roles.userCreateError", "Error creating user:")} ${err.message}`);
    }
  }

  async function handleResetPassword(e) {
    e.preventDefault();
    if (!activeUserToReset) return;
    if (newPassword.trim().length < 6) {
      toast.error(t("roles.minPasswordResetError", "Password must be at least 6 characters long."));
      return;
    }
    try {
      await apiRequest(`/admin/users/${activeUserToReset.id}/reset-password`, "POST", {
        new_password: newPassword,
        force_change_on_login: forceChangeOnLogin,
        reason: resetReason.trim() || null,
      });
      toast.success(
        forceChangeOnLogin
          ? t(
              "roles.emergencyResetDoneForce",
              `Emergency password reset for ${activeUserToReset.username} succeeded. They must set a new password on next login.`,
              { username: activeUserToReset.username }
            )
          : t("roles.emergencyResetDone", `Password for ${activeUserToReset.username} reset successfully!`, {
              username: activeUserToReset.username,
            })
      );
      setResetPassModal(false);
      setNewPassword("");
      setResetReason("");
      setForceChangeOnLogin(true);
      loadData();
    } catch (err) {
      toast.error(`${t("roles.resetPasswordError", "Error resetting password:")} ${err.message}`);
    }
  }

  return (
    <div className="p-6 lg:p-8 flex flex-col gap-5 max-w-[1600px] mx-auto w-full lg:h-full lg:min-h-0 lg:overflow-hidden">
      {/* Top Header */}
      <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/90 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-indigo-600" />
              <span>{t("roles.title", "Roles & Dynamic Authorization")}</span>
            </h1>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {t("roles.subtitle", "Dynamic tile-based permission matrix and warehouse user provisioning.")}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={openAddUserModal}
            className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t("roles.provisionUser", "+ Provision User")}</span>
          </button>
        </div>
      </div>

      {/* Super Admin Governance: Mandatory Expiry Rule for Floor Counting */}
      {user?.role?.code === "SUPER_ADMIN" && (
        <div className="shrink-0 bento-card p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs bg-slate-50/70">
          <div>
            <div className="font-bold text-slate-900 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-indigo-600" />
              <span>{t("roles.expiryGovernanceTitle", "Floor Counting — Mandatory Expiry Governance")}</span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {t(
                "roles.expiryGovernanceSub",
                "Keep ON to require expiry before counting quantity. Turn OFF temporarily when expiry documents arrive later; Supervisors add expiries in Monthly Inventory → Rectify."
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              disabled={savingRules}
              onClick={() => handleToggleExpiryRule("mandatory_expiry_carton")}
              className={`px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                expiryRules.mandatory_expiry_carton
                  ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                  : "bg-amber-50 text-amber-800 border-amber-300"
              }`}
            >
              {t("roles.cartonMandatoryLabel", "Carton Floor:")}{" "}
              {expiryRules.mandatory_expiry_carton
                ? t("roles.mandatoryOn", "Mandatory ON")
                : t("roles.optionalOff", "Optional OFF")}
            </button>
            <button
              type="button"
              disabled={savingRules}
              onClick={() => handleToggleExpiryRule("mandatory_expiry_loose")}
              className={`px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                expiryRules.mandatory_expiry_loose
                  ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                  : "bg-amber-50 text-amber-800 border-amber-300"
              }`}
            >
              {t("roles.looseMandatoryLabel", "Loose Units:")}{" "}
              {expiryRules.mandatory_expiry_loose
                ? t("roles.mandatoryOn", "Mandatory ON")
                : t("roles.optionalOff", "Optional OFF")}
            </button>
          </div>
        </div>
      )}

      {/* Tabs as PaceUI Pills */}
      <div className="shrink-0 flex items-center justify-between">
        <div className="flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200 text-xs font-bold shadow-2xs">
          <button
            onClick={() => setTab("tiles")}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-all cursor-pointer ${
              tab === "tiles"
                ? "bg-white text-indigo-700 shadow-2xs font-bold"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>{t("roles.tilesTab", "Tiles & Permission Matrix")} ({tilesData.length})</span>
          </button>
          <button
            onClick={() => setTab("users")}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-all cursor-pointer ${
              tab === "users"
                ? "bg-white text-indigo-700 shadow-2xs font-bold"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>{t("roles.usersTab", "Warehouse User Directory")} ({usersList.length})</span>
          </button>
        </div>
      </div>

      {/* TAB 1: Tiles & Sub-Permission Matrix */}
      {tab === "tiles" && (
        <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto pr-0.5">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {tilesData.map((tile) => (
            <div
              key={tile.id}
              className="bento-card p-5 flex flex-col justify-between space-y-4 hover:border-indigo-300"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="px-2 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-700 font-mono text-[10px] font-bold">
                    {tile.tile_key}
                  </span>
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                    {tile.category}
                  </span>
                </div>

                <div>
                  <h3 className="text-sm font-bold text-slate-900">{tile.title}</h3>
                  <div className="text-[11px] text-slate-400 font-mono mt-0.5">{tile.route_path}</div>
                </div>

                <div className="space-y-1.5 pt-1">
                  <div className="text-[10px] font-bold text-slate-400 uppercase">
                    {t("roles.assignedRoles", "Assigned Roles")}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {tile.assigned_roles?.map((r, i) => (
                      <span
                        key={i}
                        className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-semibold"
                      >
                        {typeof r === "string" ? r : r?.name}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100">
                <button
                  onClick={() => handleOpenDrawer(tile)}
                  className="w-full py-2 px-3 rounded-xl bg-slate-50 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 font-bold text-xs flex items-center justify-center gap-1.5 border border-slate-200 hover:border-indigo-200 transition-colors cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>{t("roles.configureRolesBtn", "Configure Access Roles")}</span>
                </button>
              </div>
            </div>
          ))}
        </div>
        </div>
      )}

      {/* TAB 2: User Management Directory */}
      {tab === "users" && (
        <div className="bento-card overflow-hidden lg:flex-1 lg:min-h-0 flex flex-col">
          <div className="shrink-0 p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 bg-slate-50/50">
            <div>
              <h2 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                {t("roles.directoryTitle", "Staff & Supervisor Identity Directory")}
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {t(
                  "roles.noDeletePolicy",
                  "Users cannot be deleted to preserve pharma audit trails — use Disable instead."
                )}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full">
                {usersList.filter((u) => u.is_active).length} {t("roles.activeBadge", "Active")}
              </span>
              <span className="text-[11px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-3 py-1 rounded-full">
                {usersList.length} {t("roles.totalBadge", "Total")}
              </span>
            </div>
          </div>

          {/* Mobile & Portrait Tablet User Cards (< 1024px) */}
          <div className="lg:hidden p-3 grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {usersList.map((u) => {
              const isSelf = u.id === user?.id;
              return (
                <div
                  key={`mob-user-${u.id}`}
                  className={`rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2.5 ${
                    !u.is_active ? "opacity-75 bg-slate-50" : ""
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`w-8 h-8 rounded-lg font-bold flex items-center justify-center text-xs shrink-0 ${
                          u.is_active ? "bg-indigo-100 text-indigo-700" : "bg-slate-200 text-slate-500"
                        }`}
                      >
                        {u.full_name ? u.full_name[0] : "U"}
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-sm text-slate-900 truncate">{u.full_name}</div>
                        <div className="text-[11px] font-mono text-slate-400 truncate">@{u.username}</div>
                      </div>
                    </div>
                    {u.is_active ? (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                        {t("roles.activeBadge", "Active")}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200 shrink-0">
                        {t("roles.disabledBadge", "Disabled")}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="px-2 py-0.5 rounded-full font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                      {u.role?.name || "Staff"}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold">
                      {u.warehouse?.name || t("roles.nationalHqLabel", "National HQ (All Angola)")}
                    </span>
                    {u.must_change_password && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                        {t("roles.pwdResetRequiredBadge", "Pwd Change Pending")}
                      </span>
                    )}
                  </div>

                  <div className="text-[11px] text-slate-600 truncate">
                    {u.email ? u.email : t("roles.optionalEmailNotSet", "Optional / Not set")}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => openEditUserModal(u)}
                      className="flex-1 py-1.5 px-2.5 rounded-lg bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 font-bold text-[11px] inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <UserCog className="w-3 h-3" />
                      <span>{t("roles.editBtn", "Edit")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveUserToReset(u);
                        setNewPassword("");
                        setResetReason("");
                        setForceChangeOnLogin(true);
                        setCopiedTempPwd(false);
                        setResetPassModal(true);
                      }}
                      className="flex-1 py-1.5 px-2.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 font-bold text-[11px] inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <KeyRound className="w-3 h-3" />
                      <span>{t("roles.emergencyResetBtn", "Reset")}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isSelf}
                      onClick={() => handleToggleUserStatus(u)}
                      className={`py-1.5 px-2.5 rounded-lg font-bold text-[11px] inline-flex items-center justify-center gap-1 border cursor-pointer disabled:opacity-40 ${
                        u.is_active
                          ? "bg-rose-50 text-rose-700 border-rose-200"
                          : "bg-emerald-50 text-emerald-700 border-emerald-200"
                      }`}
                    >
                      <Power className="w-3 h-3" />
                      <span>{u.is_active ? t("roles.disableBtn", "Disable") : t("roles.enableBtn", "Enable")}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="hidden lg:block flex-1 min-h-0 overflow-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-50 shadow-2xs">
                <tr className="bg-slate-50 border-b border-slate-200/80 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  <th className="py-3 px-4">{t("roles.colUser", "User")}</th>
                  <th className="py-3 px-4">{t("roles.colEmail", "Email")}</th>
                  <th className="py-3 px-4">{t("roles.colRole", "Role")}</th>
                  <th className="py-3 px-4">{t("roles.colScope", "Warehouse Scope")}</th>
                  <th className="py-3 px-4 text-center">{t("roles.colStatus", "Status")}</th>
                  <th className="py-3 px-4 text-right">{t("roles.colActions", "Actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {usersList.map((u) => {
                  const isSelf = u.id === user?.id;
                  return (
                    <tr
                      key={u.id}
                      className={`hover:bg-slate-50/70 transition-colors ${!u.is_active ? "bg-slate-50/60 opacity-75" : ""}`}
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          <div
                            className={`w-7 h-7 rounded-lg font-bold flex items-center justify-center text-xs ${
                              u.is_active ? "bg-indigo-100 text-indigo-700" : "bg-slate-200 text-slate-500"
                            }`}
                          >
                            {u.full_name ? u.full_name[0] : "U"}
                          </div>
                          <div>
                            <div className="font-bold text-slate-900 flex items-center gap-1.5">
                              <span>{u.full_name}</span>
                              {u.must_change_password && (
                                <span className="px-1.5 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 text-[9px] font-bold">
                                  {t("roles.pwdResetRequiredBadge", "Pwd Change Pending")}
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono">{u.username}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        {u.email ? (
                          <span className="text-slate-700 font-medium">{u.email}</span>
                        ) : ["CARTON_STAFF", "LOOSE_STAFF", "DISPLAY_STAFF"].includes(u.role?.code) ? (
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-500 border border-slate-200 text-[10px] font-semibold">
                            {t("roles.optionalEmailNotSet", "Optional / Not set")}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">
                            {t("roles.missingEmail", "Missing Email")}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                          {u.role?.name || "Staff"}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-800">
                        {u.warehouse?.name || t("roles.nationalHqLabel", "National HQ (All Angola)")}
                      </td>
                      <td className="py-3 px-4 text-center">
                        {u.is_active ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            {t("roles.activeBadge", "Active")}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                            {t("roles.disabledBadge", "Disabled")}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => openEditUserModal(u)}
                            className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 font-bold text-[11px] inline-flex items-center gap-1 transition-colors cursor-pointer"
                            title={t("roles.editProfileTooltip", "Edit profile & email")}
                          >
                            <UserCog className="w-3 h-3" />
                            <span>{t("roles.editBtn", "Edit")}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveUserToReset(u);
                              setNewPassword("");
                              setResetReason("");
                              setForceChangeOnLogin(true);
                              setCopiedTempPwd(false);
                              setResetPassModal(true);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 font-bold text-[11px] inline-flex items-center gap-1 transition-colors cursor-pointer"
                            title={t("roles.emergencyResetTooltip", "Super Admin Emergency Password Reset")}
                          >
                            <KeyRound className="w-3 h-3" />
                            <span>{t("roles.emergencyResetBtn", "Emergency Reset")}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isSelf}
                            onClick={() => handleToggleUserStatus(u)}
                            title={
                              isSelf
                                ? t("roles.selfDisableTooltip", "Cannot disable your own active Super Admin account")
                                : u.is_active
                                ? t("roles.disableTooltip", "Disable user access")
                                : t("roles.enableTooltip", "Re-enable user access")
                            }
                            className={`px-2.5 py-1 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                              u.is_active
                                ? "bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200"
                                : "bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200"
                            }`}
                          >
                            <Power className="w-3 h-3" />
                            <span>
                              {u.is_active
                                ? t("roles.disableBtn", "Disable")
                                : t("roles.enableBtn", "Enable")}
                            </span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Edit Tile Permissions Modal */}
      {selectedTile && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bento-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {t("roles.authorizeTileTitle", "Authorize Roles for Tile")}
                </h3>
                <div className="text-[11px] text-indigo-600 font-bold mt-0.5">{selectedTile.title}</div>
              </div>
              <button onClick={() => setSelectedTile(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto">
              {availableRoles.map((role) => {
                const isAssigned = selectedRoleIds.includes(role.id);
                return (
                  <button
                    key={role.id}
                    onClick={() => toggleRole(role.id)}
                    className={`w-full p-2.5 rounded-xl text-xs flex items-center justify-between border transition-colors cursor-pointer ${
                      isAssigned
                        ? "bg-indigo-50 border-indigo-200 text-indigo-900 font-bold"
                        : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <span>{role.name}</span>
                    {isAssigned && <Check className="w-4 h-4 text-indigo-600" />}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                onClick={() => setSelectedTile(null)}
                className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                {t("common.cancel", "Cancel")}
              </button>
              <button
                onClick={handleSaveTilePermissions}
                className="px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs"
              >
                {t("roles.savePermissionsBtn", "Save Permissions")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add User Modal */}
      {addUserModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bento-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Plus className="w-4 h-4 text-indigo-600" />
                <span>{t("roles.modalProvision", "Provision New Warehouse User")}</span>
              </h3>
              <button onClick={() => setAddUserModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateUser} className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-700 font-bold mb-1">{t("roles.username", "Username")}</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. mateus.f"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-slate-50 focus:bg-white text-xs"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  {t("roles.fullName", "Full Name")}{" "}
                  {isCountingRole(newUserRole) ? (
                    <span className="text-slate-400 font-normal">({t("roles.optionalLabel", "Optional")})</span>
                  ) : (
                    <span className="text-rose-500">*</span>
                  )}
                </label>
                <input
                  type="text"
                  required={!isCountingRole(newUserRole)}
                  placeholder={
                    isCountingRole(newUserRole)
                      ? t("roles.fullNameOptionalHint", "Optional (defaults to username)")
                      : "e.g. Mateus Fernandes"
                  }
                  value={newFullName}
                  onChange={(e) => setNewFullName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-slate-50 focus:bg-white text-xs"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  {t("roles.email", "Email Address")}{" "}
                  {isCountingRole(newUserRole) ? (
                    <span className="text-slate-400 font-normal">({t("roles.optionalLabel", "Optional")})</span>
                  ) : (
                    <span className="text-rose-500">*</span>
                  )}
                </label>
                <div className="relative">
                  <Mail className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required={!isCountingRole(newUserRole)}
                    placeholder={
                      isCountingRole(newUserRole)
                        ? t("roles.emailOptionalPlaceholder", "Optional for counting staff")
                        : "e.g. mateus.f@amaldina.com"
                    }
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl bg-slate-50 focus:bg-white text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">{t("roles.colRole", "Role")}</label>
                <PortalSelect
                  value={newUserRole}
                  searchable={false}
                  title={t("roles.colRole", "Role")}
                  onChange={(val) => {
                    const nextRole = String(val);
                    setNewUserRole(nextRole);
                    if (isNationalRole(nextRole)) {
                      setNewUserWarehouse("");
                    } else if (!newUserWarehouse && warehouses.length > 0) {
                      setNewUserWarehouse(String(warehouses[0].id));
                    }
                  }}
                  options={availableRoles.map((r) => ({ value: r.id, label: r.name }))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs font-semibold text-slate-800"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">{t("roles.colScope", "Warehouse Scope")}</label>
                <PortalSelect
                  value={newUserWarehouse}
                  required={!isNationalRole(newUserRole)}
                  searchable={false}
                  title={t("roles.colScope", "Warehouse Scope")}
                  onChange={(val) => setNewUserWarehouse(String(val))}
                  options={[
                    ...(isNationalRole(newUserRole)
                      ? [{ value: "", label: t("roles.nationalHqLabel", "National HQ (All Angola)") }]
                      : []),
                    ...warehouses.map((w) => ({
                      value: w.id,
                      label: `${w.name} ${w.city ? `(${w.city})` : ""}`.trim(),
                    })),
                  ]}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs font-semibold text-slate-800"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  {t("roles.initialPassword", "Initial Password")}
                </label>
                <input
                  type="text"
                  required
                  minLength={6}
                  placeholder={t("roles.initialPasswordPlaceholder", "Enter password (min 6 chars)")}
                  value={newUserPassword}
                  onChange={(e) => setNewUserPassword(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs font-mono font-bold"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setAddUserModal(false)}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  {t("cancel", "Cancel")}
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs"
                >
                  {t("roles.createUserBtn", "Create User")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit User Modal */}
      {editUserModal && editingUser && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bento-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <UserCog className="w-4 h-4 text-indigo-600" />
                <span>{t("roles.modalEditUser", "Edit Warehouse User")}</span>
              </h3>
              <button onClick={() => setEditUserModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUpdateUser} className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-700 font-bold mb-1">{t("roles.username", "Username")}</label>
                <input
                  type="text"
                  disabled
                  value={editingUser.username}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-slate-100 text-slate-500 font-mono text-xs"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  {t("roles.fullName", "Full Name")}{" "}
                  {isCountingRole(editRoleId) ? (
                    <span className="text-slate-400 font-normal">({t("roles.optionalLabel", "Optional")})</span>
                  ) : (
                    <span className="text-rose-500">*</span>
                  )}
                </label>
                <input
                  type="text"
                  required={!isCountingRole(editRoleId)}
                  value={editFullName}
                  onChange={(e) => setEditFullName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-slate-50 focus:bg-white text-xs"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  {t("roles.email", "Email Address")}{" "}
                  {isCountingRole(editRoleId) ? (
                    <span className="text-slate-400 font-normal">({t("roles.optionalLabel", "Optional")})</span>
                  ) : (
                    <span className="text-rose-500">*</span>
                  )}
                </label>
                <input
                  type="email"
                  required={!isCountingRole(editRoleId)}
                  placeholder={
                    isCountingRole(editRoleId)
                      ? t("roles.emailOptionalPlaceholder", "Optional for counting staff")
                      : "user@amaldina.com"
                  }
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-slate-50 focus:bg-white text-xs"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">{t("roles.colRole", "Role")}</label>
                <PortalSelect
                  value={editRoleId}
                  searchable={false}
                  title={t("roles.colRole", "Role")}
                  onChange={(val) => {
                    const nextRole = String(val);
                    setEditRoleId(nextRole);
                    if (isNationalRole(nextRole)) {
                      setEditWarehouseId("");
                    } else if (!editWarehouseId && warehouses.length > 0) {
                      setEditWarehouseId(String(warehouses[0].id));
                    }
                  }}
                  options={availableRoles.map((r) => ({ value: r.id, label: r.name }))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs font-semibold text-slate-800"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">{t("roles.colScope", "Warehouse Scope")}</label>
                <PortalSelect
                  value={editWarehouseId}
                  required={!isNationalRole(editRoleId)}
                  searchable={false}
                  title={t("roles.colScope", "Warehouse Scope")}
                  onChange={(val) => setEditWarehouseId(String(val))}
                  options={[
                    ...(isNationalRole(editRoleId)
                      ? [{ value: "", label: t("roles.nationalHqLabel", "National HQ (All Angola)") }]
                      : []),
                    ...warehouses.map((w) => ({
                      value: w.id,
                      label: `${w.name} ${w.city ? `(${w.city})` : ""}`.trim(),
                    })),
                  ]}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs font-semibold text-slate-800"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditUserModal(false)}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  {t("cancel", "Cancel")}
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs"
                >
                  {t("roles.saveChangesBtn", "Save Changes")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Super Admin Emergency Password Reset Modal */}
      {resetPassModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bento-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-amber-600" />
                <span>{t("roles.emergencyResetTitle", "Super Admin Emergency Password Reset")}</span>
              </h3>
              <button onClick={() => setResetPassModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleResetPassword} className="space-y-3 text-xs">
              <p className="text-slate-600">
                {t("roles.emergencyResetNote", "Set an emergency password for")}{" "}
                <span className="font-bold text-slate-900">{activeUserToReset?.full_name}</span> (
                <span className="font-mono text-indigo-700">{activeUserToReset?.username}</span>):
              </p>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-slate-700 font-bold">
                    {t("roles.newEmergencyPassword", "New Temporary / Emergency Password")}
                  </label>
                  <button
                    type="button"
                    onClick={generateStrongTempPassword}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>{t("roles.generateRandom", "Generate Strong Password")}</span>
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    required
                    minLength={6}
                    placeholder="Enter new password (min 6 chars)"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-slate-50 focus:bg-white text-xs font-mono font-bold"
                  />
                  {newPassword && (
                    <button
                      type="button"
                      onClick={copyEmergencyPassword}
                      className="px-2.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 shrink-0 cursor-pointer"
                      title={t("roles.copyPasswordTooltip", "Copy password")}
                    >
                      {copiedTempPwd ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  )}
                </div>
              </div>

              <label className="flex items-start gap-2 p-2.5 rounded-xl bg-amber-50/70 border border-amber-200/80 cursor-pointer">
                <input
                  type="checkbox"
                  checked={forceChangeOnLogin}
                  onChange={(e) => setForceChangeOnLogin(e.target.checked)}
                  className="mt-0.5 w-3.5 h-3.5 text-indigo-600 rounded-sm border-slate-300"
                />
                <span className="text-[11px] font-semibold text-amber-900">
                  {t("roles.forceChangeNextLogin", "Force user to change password on next login")}
                </span>
              </label>

              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  {t("roles.reasonOptional", "Audit Reason (Optional)")}
                </label>
                <input
                  type="text"
                  placeholder="e.g. Staff locked out before monthly inventory"
                  value={resetReason}
                  onChange={(e) => setResetReason(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-slate-50 focus:bg-white text-xs"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setResetPassModal(false)}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  {t("cancel", "Cancel")}
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-xs cursor-pointer"
                >
                  {t("roles.resetPasswordBtn", "Reset Password")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
