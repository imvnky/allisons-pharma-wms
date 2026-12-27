import React, { useState, useEffect } from "react";
import { apiRequest, API_BASE_URL } from "../services/api";
import { useAuth } from "../context/AuthContext";
import {
  Mail,
  Send,
  Clock,
  Users,
  Plus,
  Trash2,
  Eye,
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Server,
  ChevronRight,
  ChevronDown,
  Download,
  Save,
  X,
  Play,
  HelpCircle,
  Copy,
  Check
} from "lucide-react";

const WEEKDAYS = [
  { value: 0, label: "Monday" },
  { value: 1, label: "Tuesday" },
  { value: 2, label: "Wednesday" },
  { value: 3, label: "Thursday" },
  { value: 4, label: "Friday" },
  { value: 5, label: "Saturday" },
  { value: 6, label: "Sunday" },
];

export default function EmailConfigPage() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState("reports"); // reports | events | smtp | logs
  const [overview, setOverview] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [expandedJobs, setExpandedJobs] = useState({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState(null);

  // Per-rule draft edits
  const [ruleEdits, setRuleEdits] = useState({});
  const [newRecipUser, setNewRecipUser] = useState({});
  const [newRecipEmail, setNewRecipEmail] = useState({});

  // Modals
  const [previewModal, setPreviewModal] = useState(null);
  const [viewEmailHtmlModal, setViewEmailHtmlModal] = useState(null);
  const [showParamsModal, setShowParamsModal] = useState(false);
  const [copiedParam, setCopiedParam] = useState(null);
  const [sendTestModal, setSendTestModal] = useState(null);
  const [smtpTestEmail, setSmtpTestEmail] = useState("");
  const [smtpTesting, setSmtpTesting] = useState(false);
  const [smtpTestResult, setSmtpTestResult] = useState(null);

  useEffect(() => {
    loadOverview();
    loadJobs();
  }, []);

  async function loadOverview() {
    setLoading(true);
    try {
      const data = await apiRequest("/email-center/overview");
      setOverview(data);
      const map = {};
      (data.rules || []).forEach((r) => {
        map[r.id] = { ...r };
      });
      setRuleEdits(map);
    } catch (err) {
      console.error("Failed to load email center:", err);
    } finally {
      setLoading(false);
    }
  }

  async function loadJobs() {
    try {
      const data = await apiRequest("/email-center/jobs?limit=50");
      setJobs(data || []);
    } catch (err) {
      console.error("Failed to load email audit jobs:", err);
    }
  }

  function updateField(ruleId, field, value) {
    setRuleEdits((prev) => ({
      ...prev,
      [ruleId]: {
        ...prev[ruleId],
        [field]: value,
      },
    }));
  }

  async function handleSaveRule(ruleId) {
    const r = ruleEdits[ruleId];
    if (!r) return;
    setSavingId(ruleId);
    try {
      await apiRequest(`/email-center/rules/${ruleId}`, "PUT", {
        is_enabled: r.is_enabled,
        sender_email: r.sender_email,
        sender_name: r.sender_name,
        warehouse_scope: r.warehouse_scope,
        schedule_frequency: r.schedule_frequency,
        schedule_time: r.schedule_time,
        schedule_day: r.schedule_day !== null && r.schedule_day !== "" ? parseInt(r.schedule_day, 10) : null,
        interval_hours: parseInt(r.interval_hours, 10) || 24,
        timezone: r.timezone,
        subject_template: r.subject_template,
        body_intro_template: r.body_intro_template,
        attach_excel: r.attach_excel,
        auto_include_supervisor: r.auto_include_supervisor,
      });
      alert(`Saved configuration for "${r.rule_name}".`);
      loadOverview();
    } catch (err) {
      alert("Failed to save rule: " + err.message);
    } finally {
      setSavingId(null);
    }
  }

  async function handleAddUserRecipient(ruleId) {
    const uidStr = newRecipUser[ruleId];
    if (!uidStr) return;
    const u = (overview?.available_users || []).find((x) => String(x.id) === String(uidStr));
    if (!u || !u.email) return;
    try {
      await apiRequest(`/email-center/rules/${ruleId}/recipients`, "POST", {
        user_id: u.id,
        email: u.email,
        display_name: u.full_name,
      });
      setNewRecipUser((prev) => ({ ...prev, [ruleId]: "" }));
      loadOverview();
    } catch (err) {
      alert("Failed to add user: " + err.message);
    }
  }

  async function handleAddCustomRecipient(ruleId) {
    const email = (newRecipEmail[ruleId] || "").trim();
    if (!email || !email.includes("@")) {
      alert("Please enter a valid email address.");
      return;
    }
    try {
      await apiRequest(`/email-center/rules/${ruleId}/recipients`, "POST", {
        email,
        display_name: email.split("@")[0],
      });
      setNewRecipEmail((prev) => ({ ...prev, [ruleId]: "" }));
      loadOverview();
    } catch (err) {
      alert("Failed to add email: " + err.message);
    }
  }

  async function handleRemoveRecipient(recipientId) {
    try {
      await apiRequest(`/email-center/recipients/${recipientId}`, "DELETE");
      loadOverview();
    } catch (err) {
      alert("Failed to remove recipient: " + err.message);
    }
  }

  async function handlePreviewDraft(ruleId) {
    try {
      const data = await apiRequest(`/email-center/rules/${ruleId}/preview`, "POST");
      setPreviewModal(data);
    } catch (err) {
      alert("Failed to render preview: " + err.message);
    }
  }

  function handleSendTest(ruleId) {
    const rule = (overview?.rules || []).find((r) => r.id === ruleId);
    if (!rule) return;
    const defaultEmail = user?.email || rule.recipients?.[0]?.email || "";
    setSendTestModal({
      rule,
      email: defaultEmail,
      sending: false,
      result: null,
    });
  }

  async function submitSendTest(e) {
    e.preventDefault();
    if (!sendTestModal?.email?.trim()) return;
    setSendTestModal((prev) => ({ ...prev, sending: true, result: null }));
    try {
      const res = await apiRequest(`/email-center/rules/${sendTestModal.rule.id}/send-test`, "POST", {
        test_email: sendTestModal.email.trim(),
      });
      setSendTestModal((prev) => ({
        ...prev,
        sending: false,
        result: { ok: res.sent_count > 0, message: res.message },
      }));
      loadJobs();
    } catch (err) {
      setSendTestModal((prev) => ({
        ...prev,
        sending: false,
        result: { ok: false, message: "Test send failed: " + err.message },
      }));
    }
  }

  async function handleSmtpConnectivityTest(e) {
    e.preventDefault();
    const target = (smtpTestEmail || user?.email || "").trim();
    if (!target) return;
    setSmtpTesting(true);
    setSmtpTestResult(null);
    try {
      const res = await apiRequest("/email-center/smtp-test", "POST", { test_email: target });
      setSmtpTestResult({ ok: true, message: res.message });
    } catch (err) {
      setSmtpTestResult({ ok: false, message: err.message });
    } finally {
      setSmtpTesting(false);
    }
  }

  function copyParamToken(token) {
    navigator.clipboard.writeText(token);
    setCopiedParam(token);
    setTimeout(() => setCopiedParam(null), 1500);
  }

  async function handleRunNow(ruleId) {
    if (!confirm("Send this report right now to all configured active recipients?")) return;
    try {
      const res = await apiRequest(`/email-center/rules/${ruleId}/run-now`, "POST");
      alert(res.message);
      loadJobs();
    } catch (err) {
      alert("Dispatch failed: " + err.message);
    }
  }

  async function handleDownloadAttachment(job) {
    try {
      const token = localStorage.getItem("allisons_token");
      const res = await fetch(`${API_BASE_URL}/email-center/jobs/${job.id}/attachment`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error("Attachment could not be downloaded.");
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = job.attachment_filename || `report_job_${job.id}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      alert(err.message);
    }
  }

  function renderRuleCard(rule) {
    const ed = ruleEdits[rule.id] || rule;
    const isReport = rule.rule_type === "SCHEDULED_REPORT";
    const isSaving = savingId === rule.id;

    return (
      <div key={rule.id} className="bento-card p-5 space-y-4 border-l-4 border-l-indigo-600">
        {/* Card Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-black text-slate-900">{rule.rule_name}</h3>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                  ed.is_enabled
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-slate-100 text-slate-500 border-slate-200"
                }`}
              >
                {ed.is_enabled ? "ENABLED" : "DISABLED"}
              </span>
            </div>
            <div className="text-[10px] font-mono text-slate-400 mt-0.5">{rule.rule_code}</div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(ed.is_enabled)}
                onChange={(e) => updateField(rule.id, "is_enabled", e.target.checked)}
                className="rounded border-slate-300 text-indigo-600"
              />
              <span>Active</span>
            </label>
            <button
              type="button"
              onClick={() => handlePreviewDraft(rule.id)}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 flex items-center gap-1 cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5 text-indigo-600" />
              <span>Preview Draft</span>
            </button>
            <button
              type="button"
              onClick={() => handleSendTest(rule.id)}
              className="px-3 py-1.5 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-xs font-bold text-indigo-700 flex items-center gap-1 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Send Test</span>
            </button>
            {isReport && (
              <button
                type="button"
                onClick={() => handleRunNow(rule.id)}
                className="px-3 py-1.5 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-xs font-bold text-emerald-700 flex items-center gap-1 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Run Now</span>
              </button>
            )}
            <button
              type="button"
              disabled={isSaving}
              onClick={() => handleSaveRule(rule.id)}
              className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer shadow-xs"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isSaving ? "Saving..." : "Save"}</span>
            </button>
          </div>
        </div>

        {/* Sender Identity & Scope */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Sender Email (From)</label>
            <input
              type="email"
              value={ed.sender_email || ""}
              onChange={(e) => updateField(rule.id, "sender_email", e.target.value)}
              placeholder="reports@amaldina.com"
              className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-mono text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Display Name</label>
            <input
              type="text"
              value={ed.sender_name || ""}
              onChange={(e) => updateField(rule.id, "sender_name", e.target.value)}
              placeholder="Amaldina WMS Reports"
              className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Warehouse Scope</label>
            <select
              value={ed.warehouse_scope || "ALL"}
              onChange={(e) => updateField(rule.id, "warehouse_scope", e.target.value)}
              className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold"
            >
              <option value="ALL">All Warehouses (Consolidated)</option>
              {(overview?.warehouses || []).map((w) => (
                <option key={w.id} value={String(w.id)}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Schedule Row (Reports) */}
        {isReport && (
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 grid grid-cols-1 sm:grid-cols-5 gap-3 text-xs items-end">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Interval</label>
              <select
                value={ed.schedule_frequency || "DAILY"}
                onChange={(e) => updateField(rule.id, "schedule_frequency", e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold"
              >
                <option value="DAILY">Daily</option>
                <option value="WEEKLY">Weekly</option>
                <option value="MONTHLY">Monthly</option>
                <option value="INTERVAL_HOURS">Every N Hours</option>
              </select>
            </div>

            {ed.schedule_frequency === "WEEKLY" && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Day of Week</label>
                <select
                  value={ed.schedule_day ?? 0}
                  onChange={(e) => updateField(rule.id, "schedule_day", e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold"
                >
                  {WEEKDAYS.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {ed.schedule_frequency === "MONTHLY" && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Day of Month (1–28)</label>
                <input
                  type="number"
                  min="1"
                  max="28"
                  value={ed.schedule_day ?? 1}
                  onChange={(e) => updateField(rule.id, "schedule_day", e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-xs"
                />
              </div>
            )}

            {ed.schedule_frequency === "INTERVAL_HOURS" ? (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Every (Hours)</label>
                <input
                  type="number"
                  min="1"
                  max="24"
                  value={ed.interval_hours ?? 6}
                  onChange={(e) => updateField(rule.id, "interval_hours", e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-xs"
                />
              </div>
            ) : (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Time (HH:MM)</label>
                <input
                  type="time"
                  value={ed.schedule_time || "08:00"}
                  onChange={(e) => updateField(rule.id, "schedule_time", e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-xs"
                />
              </div>
            )}

            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Timezone</label>
              <select
                value={ed.timezone || "Africa/Luanda"}
                onChange={(e) => updateField(rule.id, "timezone", e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold"
              >
                {(overview?.timezones || [{ value: "Africa/Luanda", label: "(UTC+01:00) West Africa Time — Luanda (WAT)" }, { value: "Asia/Kolkata", label: "(UTC+05:30) India Standard Time — Kolkata / Mumbai (IST)" }, { value: "UTC", label: "(UTC+00:00) Coordinated Universal Time (UTC)" }]).map((tz) => {
                  const val = typeof tz === "string" ? tz : tz.value;
                  const lbl = typeof tz === "string" ? tz : tz.label;
                  return (
                    <option key={val} value={val}>
                      {lbl}
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="flex items-center h-8">
              <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(ed.attach_excel)}
                  onChange={(e) => updateField(rule.id, "attach_excel", e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                <span>Attach .xlsx</span>
              </label>
            </div>
          </div>
        )}

        {/* Draft Subject & Body Intro */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-[11px] font-bold text-slate-600">Email Subject Template</label>
              <button
                type="button"
                onClick={() => setShowParamsModal(true)}
                className="inline-flex items-center gap-1 text-[10px] font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                title="View all supported template parameters"
              >
                <HelpCircle className="w-3 h-3" />
                <span>Parameters Guide</span>
              </button>
            </div>
            <input
              type="text"
              value={ed.subject_template || ""}
              onChange={(e) => updateField(rule.id, "subject_template", e.target.value)}
              className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Draft Intro Message</label>
            <input
              type="text"
              value={ed.body_intro_template || ""}
              onChange={(e) => updateField(rule.id, "body_intro_template", e.target.value)}
              className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs"
            />
          </div>
        </div>

        {/* Recipients Add & Remove */}
        <div className="pt-2 border-t border-slate-100 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-bold text-slate-700 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-indigo-600" />
              <span>Recipients ({rule.recipients?.length || 0})</span>
            </div>
            <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(ed.auto_include_supervisor)}
                onChange={(e) => updateField(rule.id, "auto_include_supervisor", e.target.checked)}
                className="rounded border-slate-300 text-indigo-600"
              />
              <span>Auto-include Warehouse Supervisors</span>
            </label>
          </div>

          {/* Active Recipient Pills */}
          <div className="flex flex-wrap gap-1.5">
            {(rule.recipients || []).length === 0 ? (
              <span className="text-[11px] text-slate-400 italic">No recipients added yet.</span>
            ) : (
              rule.recipients.map((rec) => (
                <span
                  key={rec.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 text-[11px] font-semibold"
                >
                  <span>{rec.display_name}</span>
                  <span className="text-[10px] font-mono text-indigo-600">({rec.email})</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveRecipient(rec.id)}
                    className="p-0.5 hover:bg-rose-100 hover:text-rose-700 rounded-full cursor-pointer"
                    title="Remove recipient"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))
            )}
          </div>

          {/* Add User or External Email */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
            <div className="flex items-center gap-1.5">
              <select
                value={newRecipUser[rule.id] || ""}
                onChange={(e) => setNewRecipUser((prev) => ({ ...prev, [rule.id]: e.target.value }))}
                className="flex-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs"
              >
                <option value="">-- Select WMS User --</option>
                {(overview?.available_users || []).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.full_name} ({u.email}) — {u.role_name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => handleAddUserRecipient(rule.id)}
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add User</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="email"
                placeholder="Or enter external email (e.g. director@amaldina.com)"
                value={newRecipEmail[rule.id] || ""}
                onChange={(e) => setNewRecipEmail((prev) => ({ ...prev, [rule.id]: e.target.value }))}
                className="flex-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs"
              />
              <button
                type="button"
                onClick={() => handleAddCustomRecipient(rule.id)}
                className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Email</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const reportRules = (overview?.rules || []).filter((r) => r.rule_type === "SCHEDULED_REPORT");
  const eventRules = (overview?.rules || []).filter((r) => r.rule_type === "EVENT_TRIGGER");

  return (
    <div className="flex-1 min-h-0 overflow-y-auto w-full">
      <div className="p-6 lg:p-8 space-y-6 max-w-[1600px] mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/90 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
              <Mail className="w-5 h-5 text-indigo-600" />
              <span>SMTP & Email Notification Center</span>
            </h1>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                overview?.smtp?.configured
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : "bg-rose-50 text-rose-700 border-rose-200"
              }`}
            >
              {overview?.smtp?.configured ? "SMTP Connected" : "SMTP Not Configured"}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure scheduled report dispatches, operational alerts, sender identities, timezones, and audit delivery logs.
          </p>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowParamsModal(true)}
            className="px-3 py-1.5 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <HelpCircle className="w-3.5 h-3.5" />
            <span>Template Parameters</span>
          </button>
          <div className="flex flex-wrap items-center p-1 rounded-xl bg-slate-100 border border-slate-200 text-xs font-bold">
          {[
            { id: "reports", label: `Scheduled Reports (${reportRules.length})`, icon: FileSpreadsheet },
            { id: "events", label: `Operational Alerts (${eventRules.length})`, icon: AlertTriangle },
            { id: "smtp", label: "SMTP Transport", icon: Server },
            { id: "logs", label: `Email Audit Logs (${jobs.length})`, icon: Clock },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                onClick={() => {
                  setActiveTab(tab.id);
                  if (tab.id === "logs") loadJobs();
                }}
                className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition-all ${
                  activeTab === tab.id ? "bg-white text-indigo-700 shadow-2xs" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
          </div>
        </div>
      </div>

      {loading ? (
        <div className="bento-card p-12 text-center text-xs text-slate-400">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-indigo-600" />
          Loading Email & Notification Center...
        </div>
      ) : activeTab === "reports" ? (
        <div className="space-y-4">{reportRules.map(renderRuleCard)}</div>
      ) : activeTab === "events" ? (
        <div className="space-y-4">{eventRules.map(renderRuleCard)}</div>
      ) : activeTab === "smtp" ? (
        <div className="bento-card p-6 max-w-2xl space-y-4 text-xs">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Server className="w-5 h-5 text-indigo-600" />
            <div>
              <h2 className="text-sm font-black text-slate-900">Active SMTP Gateway (backend/.env)</h2>
              <p className="text-[11px] text-slate-500">Authenticated via Resend domain-verified transport.</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[10px] font-bold text-slate-400 uppercase">SMTP Host</div>
              <div className="font-mono font-bold text-slate-900 mt-0.5">{overview?.smtp?.host || "Not set"}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[10px] font-bold text-slate-400 uppercase">Port / Security</div>
              <div className="font-mono font-bold text-slate-900 mt-0.5">
                {overview?.smtp?.port} ({overview?.smtp?.use_tls ? "STARTTLS" : overview?.smtp?.use_ssl ? "SSL" : "Plain"})
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[10px] font-bold text-slate-400 uppercase">SMTP Username</div>
              <div className="font-mono font-bold text-slate-900 mt-0.5">{overview?.smtp?.user || "—"}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[10px] font-bold text-slate-400 uppercase">API Key / Password</div>
              <div className="font-mono font-bold text-slate-900 mt-0.5">{overview?.smtp?.password_masked || "Not set"}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 col-span-2">
              <div className="text-[10px] font-bold text-slate-400 uppercase">Default Fallback Sender</div>
              <div className="font-mono font-bold text-indigo-700 mt-0.5">
                {overview?.smtp?.from_name} &lt;{overview?.smtp?.from_email}&gt;
              </div>
            </div>
          </div>

          <form onSubmit={handleSmtpConnectivityTest} className="pt-3 border-t border-slate-100 space-y-2.5">
            <div className="font-bold text-slate-800">Send Quick SMTP Connectivity Test</div>
            <p className="text-[11px] text-slate-500">
              Verify that the server can authenticate with Resend SMTP and deliver an email right now.
            </p>
            <div className="flex items-center gap-2">
              <input
                type="email"
                required
                placeholder={user?.email || "Enter test recipient email..."}
                value={smtpTestEmail || user?.email || ""}
                onChange={(e) => setSmtpTestEmail(e.target.value)}
                className="flex-1 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
              />
              <button
                type="submit"
                disabled={smtpTesting}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{smtpTesting ? "Sending..." : "Test SMTP"}</span>
              </button>
            </div>
            {smtpTestResult && (
              <div
                className={`p-2.5 rounded-xl border text-[11px] font-semibold ${
                  smtpTestResult.ok
                    ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                    : "bg-rose-50 text-rose-800 border-rose-200"
                }`}
              >
                {smtpTestResult.message}
              </div>
            )}
          </form>
        </div>
      ) : (
        /* Expandable Parent-Child Email Audit Logs */
        <div className="bento-card overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/60">
            <div>
              <h2 className="text-sm font-black text-slate-900">Email Dispatch Audit Logs</h2>
              <p className="text-[11px] text-slate-500">
                Click <strong>+</strong> on any job/activity row to inspect every recipient, delivery status, and archived file.
              </p>
            </div>
            <button
              onClick={loadJobs}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold text-slate-600 uppercase tracking-wider">
                  <th className="py-3 px-3 w-10 text-center">+</th>
                  <th className="py-3 px-4">Job / Activity Name</th>
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Triggered By</th>
                  <th className="py-3 px-4">Sender (From)</th>
                  <th className="py-3 px-4 text-center">Delivery</th>
                  <th className="py-3 px-4 text-right">Email & File</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {jobs.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="p-10 text-center text-slate-400">
                      No email dispatch jobs recorded yet. Use "Send Test" or "Run Now" to verify.
                    </td>
                  </tr>
                ) : (
                  jobs.map((job) => {
                    const isExpanded = Boolean(expandedJobs[job.id]);
                    return (
                      <React.Fragment key={job.id}>
                        <tr className="hover:bg-slate-50/70 transition-colors">
                          <td className="py-3 px-3 text-center">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedJobs((prev) => ({ ...prev, [job.id]: !prev[job.id] }))
                              }
                              className="w-6 h-6 rounded-lg border border-slate-200 bg-white hover:bg-indigo-50 text-slate-700 font-bold inline-flex items-center justify-center cursor-pointer"
                              title={isExpanded ? "Collapse recipients" : "Expand recipients"}
                            >
                              {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                            </button>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-bold text-slate-900">{job.job_title}</div>
                            <div className="text-[10px] text-slate-500 truncate max-w-md">{job.subject}</div>
                          </td>
                          <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap">{job.created_at}</td>
                          <td className="py-3 px-4 font-semibold text-slate-800">{job.triggered_by_name}</td>
                          <td className="py-3 px-4 font-mono text-indigo-700 text-[11px]">{job.sender_email}</td>
                          <td className="py-3 px-4 text-center whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                job.failed_count === 0
                                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                  : "bg-amber-50 text-amber-700 border-amber-200"
                              }`}
                            >
                              {job.sent_count}/{job.total_recipients} Sent
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1.5">
                              {job.rendered_html && (
                                <button
                                  type="button"
                                  onClick={() => setViewEmailHtmlModal(job)}
                                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Eye className="w-3 h-3 text-indigo-600" />
                                  <span>View Email</span>
                                </button>
                              )}
                              {job.has_attachment && (
                                <button
                                  type="button"
                                  onClick={() => handleDownloadAttachment(job)}
                                  className="px-2.5 py-1 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-[11px] font-bold text-emerald-700 inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Download className="w-3 h-3" />
                                  <span>Download File</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>

                        {isExpanded && (
                          <tr className="bg-slate-50/80">
                            <td colSpan="7" className="px-10 py-3">
                              <div className="border border-slate-200 rounded-xl bg-white overflow-hidden">
                                <table className="w-full text-left text-[11px]">
                                  <thead>
                                    <tr className="bg-slate-100 border-b border-slate-200 text-[10px] font-bold text-slate-600 uppercase">
                                      <th className="py-2 px-3">Recipient Name</th>
                                      <th className="py-2 px-3">Email Address</th>
                                      <th className="py-2 px-3 text-center">Status</th>
                                      <th className="py-2 px-3">Error / Notes</th>
                                      <th className="py-2 px-3 text-right">Sent At</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {(job.recipients || []).map((rec) => (
                                      <tr key={rec.id}>
                                        <td className="py-2 px-3 font-semibold text-slate-800">{rec.recipient_name}</td>
                                        <td className="py-2 px-3 font-mono text-indigo-700">{rec.recipient_email}</td>
                                        <td className="py-2 px-3 text-center">
                                          <span
                                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                              rec.status === "SENT"
                                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                                : "bg-rose-50 text-rose-700 border-rose-200"
                                            }`}
                                          >
                                            {rec.status}
                                          </span>
                                        </td>
                                        <td className="py-2 px-3 text-rose-600 font-mono">{rec.error_message || "—"}</td>
                                        <td className="py-2 px-3 text-right font-mono text-slate-500">{rec.sent_at}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Live Draft Preview Modal */}
      {previewModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bento-card max-w-4xl w-full p-5 space-y-3 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 shrink-0">
              <div>
                <h3 className="text-sm font-black text-slate-900">Draft Preview — {previewModal.rule_name}</h3>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  <strong>From:</strong> {previewModal.from_name} &lt;{previewModal.from_email}&gt; •{" "}
                  <strong>Subject:</strong> {previewModal.subject}
                </div>
              </div>
              <button onClick={() => setPreviewModal(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            {previewModal.attachment_filename && (
              <div className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2 shrink-0">
                <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                <span>Attachment included: {previewModal.attachment_filename}</span>
              </div>
            )}
            <div className="flex-1 overflow-y-auto border border-slate-200 rounded-xl bg-slate-50 p-3">
              <div dangerouslySetInnerHTML={{ __html: previewModal.html_body }} />
            </div>
          </div>
        </div>
      )}

      {/* View Archived Email Modal */}
      {viewEmailHtmlModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bento-card max-w-4xl w-full p-5 space-y-3 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 shrink-0">
              <div>
                <h3 className="text-sm font-black text-slate-900">{viewEmailHtmlModal.job_title}</h3>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  <strong>From:</strong> {viewEmailHtmlModal.sender_name} &lt;{viewEmailHtmlModal.sender_email}&gt; •{" "}
                  <strong>Sent:</strong> {viewEmailHtmlModal.created_at}
                </div>
              </div>
              <button onClick={() => setViewEmailHtmlModal(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto border border-slate-200 rounded-xl bg-slate-50 p-3">
              <div dangerouslySetInnerHTML={{ __html: viewEmailHtmlModal.rendered_html }} />
            </div>
          </div>
        </div>
      )}
      {/* Send Test Email Modal */}
      {sendTestModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bento-card max-w-lg w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                  <Send className="w-4 h-4 text-indigo-600" />
                  <span>Send Test Email — {sendTestModal.rule.rule_name}</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Renders the live draft and sends a real test email via Resend SMTP (logged in Email Audit Logs).
                </p>
              </div>
              <button onClick={() => setSendTestModal(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={submitSendTest} className="space-y-3 text-xs">
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] space-y-0.5">
                <div><strong>From:</strong> {ruleEdits[sendTestModal.rule.id]?.sender_name || sendTestModal.rule.sender_name} &lt;{ruleEdits[sendTestModal.rule.id]?.sender_email || sendTestModal.rule.sender_email}&gt;</div>
                <div><strong>Attachment:</strong> {sendTestModal.rule.rule_type === "SCHEDULED_REPORT" && (ruleEdits[sendTestModal.rule.id]?.attach_excel ?? sendTestModal.rule.attach_excel) ? ".xlsx Excel Report Included" : "HTML Email Only"}</div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Test Recipient Email</label>
                <input
                  type="email"
                  required
                  value={sendTestModal.email}
                  onChange={(e) => setSendTestModal((prev) => ({ ...prev, email: e.target.value }))}
                  placeholder="Enter email address..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
                />
              </div>

              {(sendTestModal.rule.recipients || []).length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] font-bold text-slate-400 uppercase">Quick-Fill from Configured Recipients</div>
                  <div className="flex flex-wrap gap-1.5">
                    {sendTestModal.rule.recipients.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setSendTestModal((prev) => ({ ...prev, email: r.email }))}
                        className="px-2 py-0.5 rounded-full bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[10px] font-semibold cursor-pointer"
                      >
                        {r.email}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {sendTestModal.result && (
                <div
                  className={`p-2.5 rounded-xl border text-[11px] font-semibold ${
                    sendTestModal.result.ok
                      ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                      : "bg-rose-50 text-rose-800 border-rose-200"
                  }`}
                >
                  {sendTestModal.result.message}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSendTestModal(null)}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-600 cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={sendTestModal.sending}
                  className="px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{sendTestModal.sending ? "Sending..." : "Send Test Now"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Template Parameters & Usage Guide Modal */}
      {showParamsModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bento-card max-w-3xl w-full p-5 space-y-4 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 shrink-0">
              <div>
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                  <HelpCircle className="w-4 h-4 text-indigo-600" />
                  <span>Supported Email Template Parameters</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Use any <code className="px-1 py-0.5 rounded bg-slate-100 text-indigo-700 font-mono">{"{{parameter}}"}</code> inside <strong>Email Subject Template</strong> or <strong>Draft Intro Message</strong>. Click Copy to insert.
                </p>
              </div>
              <button onClick={() => setShowParamsModal(false)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[10px] font-bold text-slate-600 uppercase">
                  <tr>
                    <th className="py-2.5 px-3">Parameter</th>
                    <th className="py-2.5 px-3">Description</th>
                    <th className="py-2.5 px-3">Example Output</th>
                    <th className="py-2.5 px-3">Scope</th>
                    <th className="py-2.5 px-3 text-right">Copy</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(overview?.template_parameters || []).map((p) => (
                    <tr key={p.token} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-mono font-bold text-indigo-700 whitespace-nowrap">{p.token}</td>
                      <td className="py-2.5 px-3 text-slate-700">{p.description}</td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500">{p.example}</td>
                      <td className="py-2.5 px-3 text-[11px] text-slate-500 whitespace-nowrap">{p.applies_to}</td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => copyParamToken(p.token)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-indigo-50 text-[10px] font-bold text-slate-700 cursor-pointer"
                        >
                          {copiedParam === p.token ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedParam === p.token ? "Copied" : "Copy"}</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
