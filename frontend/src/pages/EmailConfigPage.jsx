import React, { useState, useEffect, useRef } from "react";
import { apiRequest, API_BASE_URL } from "../services/api";
import { useAuth } from "../context/AuthContext";
import {
  Mail,
  Send,
  Clock,
  Users,
  Plus,
  Eye,
  FileSpreadsheet,
  AlertTriangle,
  RefreshCw,
  Server,
  ChevronRight,
  ChevronDown,
  ChevronLeft,
  Download,
  Save,
  X,
  Play,
  HelpCircle,
  Copy,
  Check,
  Bold,
  Italic,
  Underline,
  List,
  ListOrdered,
  AlignLeft,
  AlignCenter,
  Link2,
  Eraser,
  SlidersHorizontal,
  ArrowRight,
  CheckCircle2,
  Sparkles,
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

function RichTextEditor({ value, onChange, parameters = [] }) {
  const editorRef = useRef(null);
  const [showParamInsert, setShowParamInsert] = useState(false);

  useEffect(() => {
    if (editorRef.current && editorRef.current.innerHTML !== (value || "")) {
      editorRef.current.innerHTML = value || "";
    }
  }, [value]);

  function exec(cmd, val = null) {
    editorRef.current?.focus();
    document.execCommand(cmd, false, val);
    onChange(editorRef.current?.innerHTML || "");
  }

  function insertLink() {
    const url = prompt("Enter URL (e.g. https://inventory.amaldina.com):");
    if (url) exec("createLink", url);
  }

  function insertParam(token) {
    editorRef.current?.focus();
    document.execCommand("insertText", false, token);
    onChange(editorRef.current?.innerHTML || "");
    setShowParamInsert(false);
  }

  return (
    <div className="border border-slate-200 rounded-xl overflow-hidden bg-white shadow-2xs">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-1 px-2.5 py-1.5 bg-slate-50 border-b border-slate-200">
        <button
          type="button"
          onClick={() => exec("bold")}
          className="p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-700 cursor-pointer"
          title="Bold"
        >
          <Bold className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => exec("italic")}
          className="p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-700 cursor-pointer"
          title="Italic"
        >
          <Italic className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => exec("underline")}
          className="p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-700 cursor-pointer"
          title="Underline"
        >
          <Underline className="w-3.5 h-3.5" />
        </button>

        <div className="w-px h-4 bg-slate-300 mx-1" />

        <button
          type="button"
          onClick={() => exec("insertUnorderedList")}
          className="p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-700 cursor-pointer"
          title="Bullet List"
        >
          <List className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => exec("insertOrderedList")}
          className="p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-700 cursor-pointer"
          title="Numbered List"
        >
          <ListOrdered className="w-3.5 h-3.5" />
        </button>

        <div className="w-px h-4 bg-slate-300 mx-1" />

        <button
          type="button"
          onClick={() => exec("justifyLeft")}
          className="p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-700 cursor-pointer"
          title="Align Left"
        >
          <AlignLeft className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => exec("justifyCenter")}
          className="p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-700 cursor-pointer"
          title="Align Center"
        >
          <AlignCenter className="w-3.5 h-3.5" />
        </button>

        <div className="w-px h-4 bg-slate-300 mx-1" />

        <button
          type="button"
          onClick={insertLink}
          className="p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-700 cursor-pointer"
          title="Insert Link"
        >
          <Link2 className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => exec("removeFormat")}
          className="p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-700 cursor-pointer"
          title="Clear Formatting"
        >
          <Eraser className="w-3.5 h-3.5" />
        </button>

        <div className="relative ml-auto">
          <button
            type="button"
            onClick={() => setShowParamInsert((p) => !p)}
            className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
          >
            <Sparkles className="w-3 h-3" />
            <span>Insert Parameter</span>
            <ChevronDown className="w-3 h-3" />
          </button>
          {showParamInsert && (
            <div className="absolute right-0 mt-1 w-72 max-h-60 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-xl z-30 p-1.5 space-y-0.5">
              {parameters.map((p) => (
                <button
                  key={p.token}
                  type="button"
                  onClick={() => insertParam(p.token)}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-indigo-50 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="font-mono text-[11px] font-bold text-indigo-700">{p.token}</span>
                  <span className="text-[10px] text-slate-500 truncate">{p.example}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Editable Area */}
      <div
        ref={editorRef}
        contentEditable
        suppressContentEditableWarning
        onInput={(e) => onChange(e.currentTarget.innerHTML)}
        className="min-h-[130px] max-h-[240px] overflow-y-auto p-3 text-xs text-slate-800 leading-relaxed focus:outline-none [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_a]:text-indigo-600 [&_a]:underline"
      />
    </div>
  );
}

export default function EmailConfigPage() {
  const { user } = useAuth();
  const [activeTile, setActiveTile] = useState("reports"); // reports | events | smtp | logs
  const [overview, setOverview] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [expandedJobs, setExpandedJobs] = useState({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState(null);
  const [syncingJobId, setSyncingJobId] = useState(null);

  // Per-rule draft edits
  const [ruleEdits, setRuleEdits] = useState({});
  const [newRecipUser, setNewRecipUser] = useState({});
  const [newRecipEmail, setNewRecipEmail] = useState({});

  // Step-by-Step Rule Configuration Modal
  const [editingRuleId, setEditingRuleId] = useState(null);
  const [wizardStep, setWizardStep] = useState(1); // 1..4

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

  function getEmailDomain(addr) {
    const clean = (addr || "").trim().toLowerCase();
    const atIdx = clean.lastIndexOf("@");
    return atIdx >= 0 ? clean.slice(atIdx + 1) : "";
  }

  async function loadOverview({ silent = false, preserveRuleId = null } = {}) {
    if (!silent) setLoading(true);
    try {
      const data = await apiRequest("/email-center/overview");
      setOverview(data);
      setRuleEdits((prev) => {
        const nextMap = {};
        (data.rules || []).forEach((r) => {
          if (preserveRuleId && Number(r.id) === Number(preserveRuleId) && prev[r.id]) {
            nextMap[r.id] = { ...prev[r.id], recipients: r.recipients };
          } else {
            nextMap[r.id] = { ...r };
          }
        });
        return nextMap;
      });
    } catch (err) {
      console.error("Failed to load email center:", err);
    } finally {
      if (!silent) setLoading(false);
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

  function openRuleWizard(ruleId) {
    const saved = (overview?.rules || []).find((r) => r.id === ruleId);
    if (saved) {
      setRuleEdits((prev) => ({ ...prev, [ruleId]: { ...saved } }));
    }
    setEditingRuleId(ruleId);
    setWizardStep(1);
  }

  async function handleSaveRule(ruleId) {
    const ed = ruleEdits[ruleId];
    if (!ed) return;
    setSavingId(ruleId);
    try {
      await apiRequest(`/email-center/rules/${ruleId}`, "PUT", {
        is_enabled: Boolean(ed.is_enabled),
        sender_email: ed.sender_email,
        sender_name: ed.sender_name,
        warehouse_scope: ed.warehouse_scope || "ALL",
        schedule_frequency: ed.schedule_frequency,
        schedule_time: ed.schedule_time,
        schedule_day: ed.schedule_day !== null && ed.schedule_day !== "" ? Number(ed.schedule_day) : null,
        interval_hours: ed.interval_hours ? Number(ed.interval_hours) : null,
        timezone: ed.timezone,
        subject_template: ed.subject_template,
        body_intro_template: ed.body_intro_template,
        signature_html: ed.signature_html || "",
        attach_excel: Boolean(ed.attach_excel),
        auto_include_supervisor: Boolean(ed.auto_include_supervisor),
      });
      await loadOverview();
      alert("Configuration saved successfully!");
    } catch (err) {
      alert("Failed to save rule: " + err.message);
    } finally {
      setSavingId(null);
    }
  }

  async function handleToggleRuleEnabled(e, rule) {
    e.stopPropagation();
    setSavingId(rule.id);
    try {
      await apiRequest(`/email-center/rules/${rule.id}`, "PUT", {
        is_enabled: !rule.is_enabled,
      });
      await loadOverview();
    } catch (err) {
      alert("Failed to toggle rule status: " + err.message);
    } finally {
      setSavingId(null);
    }
  }

  function toggleWarehouseScope(ruleId, whIdStr) {
    const currentRaw = ruleEdits[ruleId]?.warehouse_scope || "ALL";
    if (whIdStr === "ALL") {
      updateField(ruleId, "warehouse_scope", "ALL");
      return;
    }
    const existing = currentRaw === "ALL"
      ? []
      : currentRaw.split(",").map((x) => x.trim()).filter(Boolean);
    const next = existing.includes(whIdStr)
      ? existing.filter((x) => x !== whIdStr)
      : [...existing, whIdStr];
    updateField(ruleId, "warehouse_scope", next.length === 0 ? "ALL" : next.join(","));
  }

  function toggleUserSelection(ruleId, uid) {
    setNewRecipUser((prev) => {
      const cur = Array.isArray(prev[ruleId]) ? prev[ruleId] : [];
      const next = cur.includes(uid) ? cur.filter((id) => id !== uid) : [...cur, uid];
      return { ...prev, [ruleId]: next };
    });
  }

  async function handleAddUserRecipient(ruleId) {
    const selectedIds = Array.isArray(newRecipUser[ruleId]) ? newRecipUser[ruleId] : [];
    if (selectedIds.length === 0) return;
    try {
      await apiRequest(`/email-center/rules/${ruleId}/recipients`, "POST", {
        user_ids: selectedIds.map(Number),
      });
      setNewRecipUser((prev) => ({ ...prev, [ruleId]: [] }));
      await loadOverview({ silent: true, preserveRuleId: ruleId });
    } catch (err) {
      alert("Failed to add selected users: " + err.message);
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
      await loadOverview({ silent: true, preserveRuleId: ruleId });
    } catch (err) {
      alert("Failed to add email: " + err.message);
    }
  }

  async function handleRemoveRecipient(recipientId) {
    try {
      await apiRequest(`/email-center/recipients/${recipientId}`, "DELETE");
      await loadOverview({ silent: true, preserveRuleId: editingRuleId });
    } catch (err) {
      alert("Failed to remove recipient: " + err.message);
    }
  }

  async function handleSyncJobStatus(jobId) {
    setSyncingJobId(jobId);
    try {
      const res = await apiRequest(`/email-center/jobs/${jobId}/sync-status`, "POST");
      await loadJobs();
      if (res?.restricted) {
        alert(res.message);
      } else if (res?.errors?.length) {
        alert(`${res.message}\nIssues: ${res.errors.join("; ")}`);
      }
    } catch (err) {
      alert("Delivery sync failed: " + err.message);
    } finally {
      setSyncingJobId(null);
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

  function copyParamToken(token) {
    navigator.clipboard.writeText(token);
    setCopiedParam(token);
    setTimeout(() => setCopiedParam(null), 1500);
  }

  function getScopeLabel(scope) {
    if (!scope || scope === "ALL") return "All Warehouses";
    const ids = scope.split(",").map((s) => s.trim()).filter(Boolean);
    const names = ids.map((id) => {
      const wh = (overview?.warehouses || []).find((w) => String(w.id) === id);
      return wh ? (wh.name || "").split(" ")[0] : `#${id}`;
    });
    return names.join(", ") || "All Warehouses";
  }

  function renderSubTile(rule) {
    const isReport = rule.rule_type === "SCHEDULED_REPORT";
    const recipCount = rule.recipients?.length || 0;

    return (
      <div
        key={rule.id}
        onClick={() => openRuleWizard(rule.id)}
        className={`bento-card p-4 cursor-pointer transition-all hover:shadow-md hover:-translate-y-0.5 border-l-4 flex flex-col justify-between gap-3 ${
          rule.is_enabled ? "border-l-emerald-500" : "border-l-indigo-500"
        }`}
      >
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-slate-900 leading-snug">{rule.rule_name}</h3>
              <div className="text-[10px] font-mono text-slate-400 mt-0.5">{rule.rule_code}</div>
            </div>
            <button
              type="button"
              disabled={savingId === rule.id}
              onClick={(e) => handleToggleRuleEnabled(e, rule)}
              title={rule.is_enabled ? "Click to Disable" : "Click to Enable"}
              className={`px-2.5 py-1 rounded-full text-[10px] font-bold border shrink-0 cursor-pointer transition-colors ${
                rule.is_enabled
                  ? "bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100"
                  : "bg-slate-100 text-slate-600 border-slate-300 hover:bg-indigo-50 hover:text-indigo-700 hover:border-indigo-300"
              }`}
            >
              {savingId === rule.id ? "..." : rule.is_enabled ? "ENABLED" : "DISABLED • Enable"}
            </button>
          </div>

          <div className="space-y-1 text-[11px] text-slate-600 pt-1">
            <div className="flex items-center gap-1.5 truncate">
              <Mail className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
              <span className="truncate font-medium">
                {rule.sender_name} &lt;<span className="font-mono text-[10px]">{rule.sender_email}</span>&gt;
              </span>
            </div>

            {isReport ? (
              <div className="flex items-center gap-1.5 truncate">
                <Clock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span className="truncate">
                  {rule.schedule_frequency === "INTERVAL_HOURS"
                    ? `Every ${rule.interval_hours || 6}h`
                    : `${rule.schedule_frequency} @ ${rule.schedule_time || "08:00"}`}{" "}
                  • {rule.timezone}
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 truncate">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span className="truncate">Real-time event trigger • {getScopeLabel(rule.warehouse_scope)}</span>
              </div>
            )}
          </div>
        </div>

        <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold text-[10px]">
              <Users className="w-3 h-3" />
              <span>{recipCount} recipient{recipCount === 1 ? "" : "s"}</span>
            </span>
            {isReport && rule.attach_excel && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[10px]">
                <FileSpreadsheet className="w-3 h-3" />
                <span>.xlsx</span>
              </span>
            )}
          </div>

          <span className="inline-flex items-center gap-1 font-bold text-indigo-600 text-[11px] shrink-0">
            <SlidersHorizontal className="w-3 h-3" />
            <span>Configure</span>
            <ArrowRight className="w-3 h-3" />
          </span>
        </div>
      </div>
    );
  }

  const reportRules = (overview?.rules || []).filter((r) => r.rule_type === "SCHEDULED_REPORT");
  const eventRules = (overview?.rules || []).filter((r) => r.rule_type === "EVENT_TRIGGER");
  const activeRule = editingRuleId ? (overview?.rules || []).find((r) => r.id === editingRuleId) : null;
  const activeEdit = activeRule ? ruleEdits[activeRule.id] || activeRule : null;

  const mainTiles = [
    {
      id: "reports",
      title: "Scheduled Reports",
      subtitle: "Automated Excel & HTML report dispatches",
      count: `${reportRules.filter((r) => r.is_enabled).length}/${reportRules.length} Active`,
      icon: FileSpreadsheet,
      accent: "indigo",
    },
    {
      id: "events",
      title: "Operational Alerts",
      subtitle: "Event-triggered notifications & password emails",
      count: `${eventRules.filter((r) => r.is_enabled).length}/${eventRules.length} Active`,
      icon: AlertTriangle,
      accent: "amber",
    },
    {
      id: "smtp",
      title: "SMTP Transport",
      subtitle: overview?.smtp?.host ? `${overview.smtp.host}:${overview.smtp.port}` : "Gateway Settings",
      count: overview?.smtp?.configured ? "Connected" : "Not Configured",
      icon: Server,
      accent: "emerald",
    },
    {
      id: "logs",
      title: "Email Audit Logs",
      subtitle: "Parent–child delivery tracking & archives",
      count: `${jobs.length} Dispatch Jobs`,
      icon: Clock,
      accent: "slate",
    },
  ];

  const wizardSteps = [
    { num: 1, title: "Sender & Scope" },
    { num: 2, title: activeRule?.rule_type === "SCHEDULED_REPORT" ? "Schedule & Timezone" : "Trigger & Scope" },
    { num: 3, title: "Recipients" },
    { num: 4, title: "Email Draft Editor" },
  ];

  return (
    <div className="flex-1 min-h-0 overflow-y-auto w-full">
      <div className="p-6 lg:p-8 space-y-6">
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
              Select a category tile below, then click any notification tile to configure sender identity, schedule, recipients, and rich-text draft.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowParamsModal(true)}
            className="px-3.5 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
          >
            <HelpCircle className="w-4 h-4" />
            <span>Template Parameters Guide</span>
          </button>
        </div>

        {/* Four Main Bento Tiles */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {mainTiles.map((tile) => {
            const Icon = tile.icon;
            const isSelected = activeTile === tile.id;
            return (
              <button
                key={tile.id}
                type="button"
                onClick={() => {
                  setActiveTile(tile.id);
                  if (tile.id === "logs") loadJobs();
                }}
                className={`text-left bento-card p-4 transition-all cursor-pointer border-2 ${
                  isSelected
                    ? "border-indigo-600 bg-indigo-50/40 shadow-md"
                    : "border-transparent hover:border-slate-300 hover:shadow-sm"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div
                    className={`p-2.5 rounded-xl ${
                      isSelected ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-700"
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                      isSelected
                        ? "bg-indigo-600 text-white border-indigo-600"
                        : "bg-slate-50 text-slate-600 border-slate-200"
                    }`}
                  >
                    {tile.count}
                  </span>
                </div>
                <div className="mt-3">
                  <div className="text-sm font-black text-slate-900">{tile.title}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{tile.subtitle}</div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Active Tile Content */}
        {loading ? (
          <div className="bento-card p-12 text-center text-xs text-slate-400">
            <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-indigo-600" />
            Loading Email & Notification Center...
          </div>
        ) : activeTile === "reports" ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-black text-slate-800">
                Scheduled Reports ({reportRules.length}) — Click any report tile to configure
              </h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {reportRules.map(renderSubTile)}
            </div>
          </div>
        ) : activeTile === "events" ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-black text-slate-800">
                Operational Alerts ({eventRules.length}) — Click any alert tile to configure
              </h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {eventRules.map(renderSubTile)}
            </div>
          </div>
        ) : activeTile === "smtp" ? (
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

            {jobs.some((j) => j.sync_restricted || (j.queued_count > 0 && j.delivered_count === 0)) && (
              <div className="px-4 py-2.5 bg-sky-50 border-b border-sky-200 text-[11px] text-sky-900 flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong>Relay Handoff vs Inbox Delivery:</strong>{" "}
                  <span className="font-semibold">Accepted by Relay</span> means the SMTP relay (Resend) queued the message; final inbox/bounce status requires either a{" "}
                  <strong>Full Access</strong> Resend API key or adding webhook{" "}
                  <code className="px-1.5 py-0.5 rounded bg-white border border-sky-200 font-mono text-[10px]">
                    https://inventory.amaldina.com/api/v1/email-center/webhooks/resend
                  </code>.
                </span>
              </div>
            )}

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
                      <td colSpan={7} className="py-12 text-center text-slate-400">
                        No email dispatch jobs recorded yet. Use <strong>Send Test</strong> or <strong>Run Now</strong> inside any rule tile.
                      </td>
                    </tr>
                  ) : (
                    jobs.map((job) => {
                      const isExpanded = Boolean(expandedJobs[job.id]);
                      return (
                        <React.Fragment key={job.id}>
                          {/* Parent Job Row */}
                          <tr className="hover:bg-slate-50/80 transition-colors">
                            <td className="py-3 px-3 text-center">
                              <button
                                onClick={() => setExpandedJobs((prev) => ({ ...prev, [job.id]: !prev[job.id] }))}
                                className="w-6 h-6 rounded-lg border border-slate-200 bg-white hover:bg-indigo-50 text-slate-700 inline-flex items-center justify-center font-bold cursor-pointer"
                                title={isExpanded ? "Collapse recipients" : "Expand recipients"}
                              >
                                {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                              </button>
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-bold text-slate-900">{job.job_title}</div>
                              <div className="text-[10px] font-mono text-slate-400">
                                {job.rule_code} • {job.trigger_mode}
                              </div>
                            </td>
                            <td className="py-3 px-4 font-mono text-[11px] text-slate-600">{job.created_at}</td>
                            <td className="py-3 px-4 font-semibold text-slate-800">
                              {job.triggered_by_name || job.triggered_by || "System Scheduler"}
                            </td>
                            <td className="py-3 px-4 text-[11px] font-mono text-slate-600">
                              {job.sender_name} &lt;{job.sender_email}&gt;
                            </td>
                            <td className="py-3 px-4 text-center">
                              {(() => {
                                const tot = job.total_recipients || 0;
                                const deliv = job.delivered_count || 0;
                                const fail = job.failed_count || 0;
                                const queued = job.queued_count ?? Math.max(0, (job.sent_count || 0) - deliv);
                                if (fail > 0) {
                                  return (
                                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold border bg-amber-50 text-amber-800 border-amber-200 whitespace-nowrap">
                                      {deliv > 0 ? `${deliv}/${tot} Delivered` : `${job.sent_count}/${tot} Relayed`} • {fail} Failed
                                    </span>
                                  );
                                }
                                if (tot > 0 && deliv === tot) {
                                  return (
                                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold border bg-emerald-50 text-emerald-700 border-emerald-200 whitespace-nowrap">
                                      {deliv}/{tot} Delivered
                                    </span>
                                  );
                                }
                                if (deliv > 0) {
                                  return (
                                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold border bg-emerald-50 text-emerald-700 border-emerald-200 whitespace-nowrap">
                                      {deliv} Delivered • {queued} At Relay
                                    </span>
                                  );
                                }
                                if ((job.sent_count || 0) > 0) {
                                  return (
                                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold border bg-sky-50 text-sky-800 border-sky-200 whitespace-nowrap">
                                      {job.sent_count}/{tot} Accepted by Relay
                                    </span>
                                  );
                                }
                                return (
                                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold border bg-rose-50 text-rose-700 border-rose-200 whitespace-nowrap">
                                    0/{tot} Failed
                                  </span>
                                );
                              })()}
                            </td>
                            <td className="py-3 px-4 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                {job.can_sync_delivery && (
                                  <button
                                    type="button"
                                    disabled={syncingJobId === job.id}
                                    onClick={() => handleSyncJobStatus(job.id)}
                                    title="Query Resend for actual MX inbox delivery / bounce status"
                                    className="px-2.5 py-1 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-[11px] font-bold text-indigo-700 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  >
                                    <RefreshCw className={`w-3 h-3 ${syncingJobId === job.id ? "animate-spin" : ""}`} />
                                    <span>{syncingJobId === job.id ? "Syncing..." : "Sync Delivery"}</span>
                                  </button>
                                )}
                                {(job.rendered_html || job.has_html) && (
                                  <button
                                    onClick={() => setViewEmailHtmlModal(job)}
                                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Eye className="w-3 h-3 text-indigo-600" />
                                    <span>View Email</span>
                                  </button>
                                )}
                                {job.has_attachment && (
                                  <button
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

                          {/* Child Expanded Recipient Rows */}
                          {isExpanded && (
                            <tr className="bg-slate-50/70">
                              <td colSpan={7} className="px-8 py-3 border-b border-slate-200">
                                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                                  <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                                    Individual Recipient Delivery Breakdown ({job.recipients?.length || 0})
                                  </div>
                                  <div className="text-[10px] text-slate-500">
                                    Note: <strong>ACCEPTED BY RELAY</strong> means the SMTP relay queued the email; click <strong>Sync Delivery</strong> to verify MX delivery or bounce details.
                                  </div>
                                </div>
                                <div className="border border-slate-200 rounded-xl bg-white overflow-hidden">
                                  <table className="w-full text-left text-[11px]">
                                    <thead className="bg-slate-50 border-b border-slate-200 text-[10px] text-slate-500 uppercase">
                                      <tr>
                                        <th className="py-2 px-3">Recipient Name</th>
                                        <th className="py-2 px-3">Email Address</th>
                                        <th className="py-2 px-3">Delivery Status</th>
                                        <th className="py-2 px-3">Relay / Bounce Detail</th>
                                        <th className="py-2 px-3">Sent At</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {(job.recipients || []).map((rec) => {
                                        const ds = (
                                          rec.delivery_status ||
                                          (rec.status === "FAILED" ? "FAILED" : "QUEUED_AT_RELAY")
                                        ).toUpperCase();
                                        const pill =
                                          ds === "DELIVERED"
                                            ? { cls: "bg-emerald-50 text-emerald-700 border border-emerald-200", label: "DELIVERED" }
                                            : ds === "BOUNCED"
                                            ? { cls: "bg-rose-50 text-rose-700 border border-rose-200", label: "BOUNCED" }
                                            : ds === "COMPLAINED"
                                            ? { cls: "bg-rose-50 text-rose-700 border border-rose-200", label: "SPAM COMPLAINT" }
                                            : ds === "FAILED"
                                            ? { cls: "bg-rose-50 text-rose-700 border border-rose-200", label: "FAILED" }
                                            : ds === "DELAYED"
                                            ? { cls: "bg-amber-50 text-amber-800 border border-amber-200", label: "DELAYED" }
                                            : { cls: "bg-sky-50 text-sky-800 border border-sky-200", label: "ACCEPTED BY RELAY" };
                                        const isErr = ds === "BOUNCED" || ds === "FAILED" || ds === "COMPLAINED";
                                        const detailTxt = rec.error_message || rec.delivery_detail || rec.relay_response || "—";
                                        return (
                                          <tr key={rec.id}>
                                            <td className="py-2 px-3 font-semibold text-slate-800">{rec.recipient_name || "—"}</td>
                                            <td className="py-2 px-3 font-mono text-indigo-700">{rec.recipient_email}</td>
                                            <td className="py-2 px-3 whitespace-nowrap">
                                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${pill.cls}`}>
                                                {pill.label}
                                              </span>
                                            </td>
                                            <td className={`py-2 px-3 font-mono ${isErr ? "text-rose-600 font-semibold" : "text-slate-600"}`}>
                                              {detailTxt}
                                            </td>
                                            <td className="py-2 px-3 font-mono text-slate-500 whitespace-nowrap">{rec.sent_at}</td>
                                          </tr>
                                        );
                                      })}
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

        {/* Step-by-Step Rule Configuration Modal */}
        {activeRule && activeEdit && (
          <div className="fixed inset-0 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4 z-50">
            <div className="bento-card max-w-4xl w-full p-5 sm:p-6 space-y-4 max-h-[92vh] flex flex-col shadow-2xl">
              {/* Modal Header */}
              <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3 shrink-0">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-black text-slate-900">{activeRule.rule_name}</h3>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                        activeEdit.is_enabled
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-slate-100 text-slate-500 border-slate-200"
                      }`}
                    >
                      {activeEdit.is_enabled ? "ACTIVE" : "DISABLED"}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 mt-0.5">{activeRule.rule_code}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingRuleId(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Stepper Bar */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 shrink-0">
                {wizardSteps.map((st) => {
                  const isCurrent = wizardStep === st.num;
                  const isDone = wizardStep > st.num;
                  return (
                    <button
                      key={st.num}
                      type="button"
                      onClick={() => setWizardStep(st.num)}
                      className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-left transition-all cursor-pointer ${
                        isCurrent
                          ? "bg-indigo-600 text-white border-indigo-600 shadow-xs"
                          : isDone
                          ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                          : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                      }`}
                    >
                      <span
                        className={`w-5 h-5 rounded-full text-[10px] font-black flex items-center justify-center shrink-0 ${
                          isCurrent
                            ? "bg-white text-indigo-600"
                            : isDone
                            ? "bg-emerald-600 text-white"
                            : "bg-slate-200 text-slate-700"
                        }`}
                      >
                        {isDone ? <Check className="w-3 h-3" /> : st.num}
                      </span>
                      <span className="text-[11px] font-bold truncate">{st.title}</span>
                    </button>
                  );
                })}
              </div>

              {/* Step Body */}
              <div className="flex-1 overflow-y-auto pr-1 space-y-4 text-xs">
                {wizardStep === 1 && (
                  <div className="space-y-4">
                    <div className={`p-4 rounded-xl border flex items-center justify-between gap-3 ${
                      activeEdit.is_enabled
                        ? "bg-emerald-50/70 border-emerald-200"
                        : "bg-slate-50 border-slate-200"
                    }`}>
                      <div>
                        <div className="font-bold text-slate-900 text-sm">
                          Notification Status: {activeEdit.is_enabled ? "Enabled (Active)" : "Disabled"}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Turn on to allow automatic scheduled or event-based email dispatches.
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => updateField(activeRule.id, "is_enabled", !activeEdit.is_enabled)}
                        className={`px-4 py-2 rounded-xl text-xs font-black border cursor-pointer transition-all ${
                          activeEdit.is_enabled
                            ? "bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600 shadow-xs"
                            : "bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-600 shadow-xs"
                        }`}
                      >
                        {activeEdit.is_enabled ? "Enabled (Click to Disable)" : "Enable Rule"}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Sender Email Address (From)
                        </label>
                        <input
                          type="email"
                          value={activeEdit.sender_email || ""}
                          onChange={(e) => updateField(activeRule.id, "sender_email", e.target.value)}
                          placeholder="reports@amaldina.com"
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-mono text-xs"
                        />
                        <p className="text-[10px] text-slate-400 mt-1">Must use verified @amaldina.com domain.</p>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Sender Display Name
                        </label>
                        <input
                          type="text"
                          value={activeEdit.sender_name || ""}
                          onChange={(e) => updateField(activeRule.id, "sender_name", e.target.value)}
                          placeholder="Amaldina WMS Reports"
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
                        />
                        <p className="text-[10px] text-slate-400 mt-1">Appears as the sender name in recipients' inbox.</p>
                      </div>
                    </div>

                    {overview?.smtp?.from_email &&
                      getEmailDomain(activeEdit.sender_email) &&
                      getEmailDomain(overview.smtp.from_email) &&
                      getEmailDomain(activeEdit.sender_email) !== getEmailDomain(overview.smtp.from_email) && (
                        <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-[11px] text-amber-900 flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          <span>
                            <strong>Sender Domain Alignment Warning:</strong> This rule sends as{" "}
                            <code>@{getEmailDomain(activeEdit.sender_email)}</code> while <code>SMTP_FROM_EMAIL</code> is{" "}
                            <code>@{getEmailDomain(overview.smtp.from_email)}</code>. Corporate domains (e.g., <code>.ae</code>)
                            strictly require SPF/DKIM/DMARC alignment on the exact sending domain.
                          </span>
                        </div>
                      )}

                    <div className="space-y-2">
                      <label className="block text-[11px] font-bold text-slate-700">
                        Warehouse Scope (Select All or Multiple Warehouses)
                      </label>
                      <div className="flex flex-wrap gap-2 p-3 rounded-xl border border-slate-200 bg-slate-50">
                        <label
                          className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition-all ${
                            (activeEdit.warehouse_scope || "ALL") === "ALL"
                              ? "bg-indigo-600 text-white border-indigo-600"
                              : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={(activeEdit.warehouse_scope || "ALL") === "ALL"}
                            onChange={() => toggleWarehouseScope(activeRule.id, "ALL")}
                            className="sr-only"
                          />
                          <span>All Warehouses (Consolidated)</span>
                        </label>

                        {(overview?.warehouses || []).map((w) => {
                          const scopeRaw = activeEdit.warehouse_scope || "ALL";
                          const selectedIds = scopeRaw === "ALL" ? [] : scopeRaw.split(",").map((s) => s.trim());
                          const isChecked = selectedIds.includes(String(w.id));
                          return (
                            <label
                              key={w.id}
                              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition-all ${
                                isChecked
                                  ? "bg-indigo-50 text-indigo-800 border-indigo-400"
                                  : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleWarehouseScope(activeRule.id, String(w.id))}
                                className="rounded border-slate-300 text-indigo-600"
                              />
                              <span>{w.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {wizardStep === 2 && (
                  <div className="space-y-4">
                    {activeRule.rule_type === "SCHEDULED_REPORT" ? (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className="block text-[11px] font-bold text-slate-700 mb-1">Dispatch Frequency</label>
                            <select
                              value={activeEdit.schedule_frequency || "DAILY"}
                              onChange={(e) => updateField(activeRule.id, "schedule_frequency", e.target.value)}
                              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold"
                            >
                              <option value="DAILY">Daily</option>
                              <option value="WEEKLY">Weekly</option>
                              <option value="MONTHLY">Monthly</option>
                              <option value="INTERVAL_HOURS">Every N Hours</option>
                            </select>
                          </div>

                          {activeEdit.schedule_frequency === "WEEKLY" && (
                            <div>
                              <label className="block text-[11px] font-bold text-slate-700 mb-1">Day of Week</label>
                              <select
                                value={activeEdit.schedule_day ?? 0}
                                onChange={(e) => updateField(activeRule.id, "schedule_day", e.target.value)}
                                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold"
                              >
                                {WEEKDAYS.map((d) => (
                                  <option key={d.value} value={d.value}>
                                    {d.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          {activeEdit.schedule_frequency === "MONTHLY" && (
                            <div>
                              <label className="block text-[11px] font-bold text-slate-700 mb-1">Day of Month (1–28)</label>
                              <input
                                type="number"
                                min="1"
                                max="28"
                                value={activeEdit.schedule_day ?? 1}
                                onChange={(e) => updateField(activeRule.id, "schedule_day", e.target.value)}
                                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-mono text-xs"
                              />
                            </div>
                          )}

                          {activeEdit.schedule_frequency === "INTERVAL_HOURS" ? (
                            <div>
                              <label className="block text-[11px] font-bold text-slate-700 mb-1">Repeat Every (Hours)</label>
                              <input
                                type="number"
                                min="1"
                                max="24"
                                value={activeEdit.interval_hours ?? 6}
                                onChange={(e) => updateField(activeRule.id, "interval_hours", e.target.value)}
                                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-mono text-xs"
                              />
                            </div>
                          ) : (
                            <div>
                              <label className="block text-[11px] font-bold text-slate-700 mb-1">Dispatch Time (HH:MM)</label>
                              <input
                                type="time"
                                value={activeEdit.schedule_time || "08:00"}
                                onChange={(e) => updateField(activeRule.id, "schedule_time", e.target.value)}
                                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-mono text-xs"
                              />
                            </div>
                          )}
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Schedule Timezone (Standard Names & IST Included)
                          </label>
                          <select
                            value={activeEdit.timezone || "Africa/Luanda"}
                            onChange={(e) => updateField(activeRule.id, "timezone", e.target.value)}
                            className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold"
                          >
                            {(overview?.timezones || []).map((tz) => {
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

                        <div className="p-4 rounded-xl bg-emerald-50/60 border border-emerald-200 flex items-center justify-between">
                          <div className="flex items-center gap-2.5">
                            <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
                            <div>
                              <div className="font-bold text-slate-900">Attach Excel Workbook (.xlsx)</div>
                              <div className="text-[11px] text-slate-500">
                                Generates and archives the full `.xlsx` report alongside the HTML email summary.
                              </div>
                            </div>
                          </div>
                          <input
                            type="checkbox"
                            checked={Boolean(activeEdit.attach_excel)}
                            onChange={(e) => updateField(activeRule.id, "attach_excel", e.target.checked)}
                            className="rounded border-slate-300 text-emerald-600 w-4 h-4 cursor-pointer"
                          />
                        </div>
                      </>
                    ) : (
                      <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                        <div className="flex items-center gap-2 font-bold text-amber-900">
                          <AlertTriangle className="w-4 h-4" />
                          <span>Real-Time Operational Event Trigger</span>
                        </div>
                        <p className="text-[11px] text-amber-800">
                          This notification dispatches immediately whenever the corresponding operational event occurs in the WMS (within the configured Warehouse Scope).
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {wizardStep === 3 && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="font-bold text-slate-800 flex items-center gap-1.5">
                        <Users className="w-4 h-4 text-indigo-600" />
                        <span>Configured Recipients ({activeRule.recipients?.length || 0})</span>
                      </div>
                      <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(activeEdit.auto_include_supervisor)}
                          onChange={(e) => updateField(activeRule.id, "auto_include_supervisor", e.target.checked)}
                          className="rounded border-slate-300 text-indigo-600"
                        />
                        <span>Auto-include Warehouse Supervisors</span>
                      </label>
                    </div>

                    <div className="flex flex-wrap gap-2 min-h-[44px] p-3 rounded-xl border border-slate-200 bg-white">
                      {(activeRule.recipients || []).length === 0 ? (
                        <span className="text-xs text-slate-400 italic">No recipients added yet. Add WMS users or external emails below.</span>
                      ) : (
                        activeRule.recipients.map((rec) => (
                          <span
                            key={rec.id}
                            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 text-xs font-semibold"
                          >
                            <span>{rec.display_name}</span>
                            <span className="text-[10px] font-mono text-indigo-600">({rec.email})</span>
                            <button
                              type="button"
                              onClick={() => handleRemoveRecipient(rec.id)}
                              className="p-0.5 hover:bg-rose-100 hover:text-rose-700 rounded-full cursor-pointer"
                              title="Remove recipient"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </span>
                        ))
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <div className="font-bold text-slate-700">Add WMS Users (Multi-Select)</div>
                          <button
                            type="button"
                            disabled={!Array.isArray(newRecipUser[activeRule.id]) || newRecipUser[activeRule.id].length === 0}
                            onClick={() => handleAddUserRecipient(activeRule.id)}
                            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-900 disabled:opacity-40 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>
                              Add Selected ({Array.isArray(newRecipUser[activeRule.id]) ? newRecipUser[activeRule.id].length : 0})
                            </span>
                          </button>
                        </div>
                        <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-xl bg-white divide-y divide-slate-100">
                          {(overview?.available_users || []).map((u) => {
                            const existingEmails = new Set((activeRule.recipients || []).map((r) => (r.email || "").toLowerCase()));
                            const alreadyAdded = existingEmails.has((u.email || "").toLowerCase());
                            const isSelected = Array.isArray(newRecipUser[activeRule.id]) && newRecipUser[activeRule.id].includes(u.id);
                            return (
                              <label
                                key={u.id}
                                className={`flex items-center gap-2.5 px-3 py-2 text-xs ${
                                  alreadyAdded ? "opacity-50 bg-slate-50 cursor-not-allowed" : "hover:bg-indigo-50/50 cursor-pointer"
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  disabled={alreadyAdded}
                                  checked={alreadyAdded || isSelected}
                                  onChange={() => !alreadyAdded && toggleUserSelection(activeRule.id, u.id)}
                                  className="rounded border-slate-300 text-indigo-600 shrink-0"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="font-bold text-slate-800 truncate">{u.full_name}</div>
                                  <div className="text-[10px] font-mono text-slate-500 truncate">
                                    {u.email} • {u.role_name}
                                  </div>
                                </div>
                                {alreadyAdded && (
                                  <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full shrink-0">
                                    Added
                                  </span>
                                )}
                              </label>
                            );
                          })}
                        </div>
                      </div>

                      <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2 min-w-0 flex flex-col justify-between">
                        <div className="space-y-2">
                          <div className="font-bold text-slate-700">Add External Email</div>
                          <p className="text-[11px] text-slate-500">
                            Enter any external director or partner email address to include in this notification.
                          </p>
                          <div className="flex items-center gap-1.5 min-w-0">
                            <input
                              type="email"
                              placeholder="director@amaldina.com"
                              value={newRecipEmail[activeRule.id] || ""}
                              onChange={(e) => setNewRecipEmail((prev) => ({ ...prev, [activeRule.id]: e.target.value }))}
                              className="flex-1 min-w-0 w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs"
                            />
                            <button
                              type="button"
                              onClick={() => handleAddCustomRecipient(activeRule.id)}
                              className="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Add</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {wizardStep === 4 && (
                  <div className="space-y-4">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-[11px] font-bold text-slate-700">Email Subject Template</label>
                        <button
                          type="button"
                          onClick={() => setShowParamsModal(true)}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                        >
                          <HelpCircle className="w-3.5 h-3.5" />
                          <span>View All Parameters</span>
                        </button>
                      </div>
                      <input
                        type="text"
                        value={activeEdit.subject_template || ""}
                        onChange={(e) => updateField(activeRule.id, "subject_template", e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Email Body Draft (Rich Text Editor — Sent with Attached File Only)
                      </label>
                      <RichTextEditor
                        value={activeEdit.body_intro_template || ""}
                        onChange={(html) => updateField(activeRule.id, "body_intro_template", html)}
                        parameters={overview?.template_parameters || []}
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Email Signature (Rich Text Editor)
                      </label>
                      <RichTextEditor
                        value={
                          activeEdit.signature_html ||
                          "<p>Best regards,<br/><strong>Amaldina • Alisons IMS</strong><br/>Automated Inventory &amp; Distribution Reporting</p>"
                        }
                        onChange={(html) => updateField(activeRule.id, "signature_html", html)}
                        parameters={overview?.template_parameters || []}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Modal Footer */}
              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handlePreviewDraft(activeRule.id)}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Preview Draft</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSendTest(activeRule.id)}
                    className="px-3 py-1.5 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-xs font-bold text-indigo-700 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Send Test</span>
                  </button>
                  {activeRule.rule_type === "SCHEDULED_REPORT" && (
                    <button
                      type="button"
                      onClick={() => handleRunNow(activeRule.id)}
                      className="px-3 py-1.5 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-xs font-bold text-emerald-700 flex items-center gap-1.5 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Run Now</span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {wizardStep > 1 && (
                    <button
                      type="button"
                      onClick={() => setWizardStep((s) => s - 1)}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 flex items-center gap-1 cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Back</span>
                    </button>
                  )}
                  {wizardStep < 4 && (
                    <button
                      type="button"
                      onClick={() => setWizardStep((s) => s + 1)}
                      className="px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <span>Next</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={savingId === activeRule.id}
                    onClick={() => handleSaveRule(activeRule.id)}
                    className="px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingId === activeRule.id ? "Saving..." : "Save Configuration"}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Live Draft Preview Modal */}
        {previewModal && (
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-[60]">
            <div className="bento-card max-w-4xl w-full p-5 space-y-3 max-h-[90vh] flex flex-col">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3 shrink-0">
                <div>
                  <h3 className="text-sm font-black text-slate-900">Email Draft Preview — {previewModal.rule_name}</h3>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    <strong>From:</strong> {previewModal.from_name} &lt;{previewModal.from_email}&gt; •{" "}
                    <strong>Subject:</strong> {previewModal.subject}
                    {previewModal.attachment_filename && (
                      <span className="ml-2 text-emerald-700 font-bold">• Attachment: {previewModal.attachment_filename}</span>
                    )}
                  </div>
                </div>
                <button onClick={() => setPreviewModal(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto border border-slate-200 rounded-xl bg-slate-50 p-3">
                <div dangerouslySetInnerHTML={{ __html: previewModal.html_body }} />
              </div>
            </div>
          </div>
        )}

        {/* View Archived Email Modal */}
        {viewEmailHtmlModal && (
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-[60]">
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
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-[60]">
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
                  <div>
                    <strong>From:</strong> {ruleEdits[sendTestModal.rule.id]?.sender_name || sendTestModal.rule.sender_name} &lt;
                    {ruleEdits[sendTestModal.rule.id]?.sender_email || sendTestModal.rule.sender_email}&gt;
                  </div>
                  <div>
                    <strong>Attachment:</strong>{" "}
                    {sendTestModal.rule.rule_type === "SCHEDULED_REPORT" &&
                    (ruleEdits[sendTestModal.rule.id]?.attach_excel ?? sendTestModal.rule.attach_excel)
                      ? ".xlsx Excel Report Included"
                      : "HTML Email Only"}
                  </div>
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
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-[60]">
            <div className="bento-card max-w-3xl w-full p-5 space-y-4 max-h-[90vh] flex flex-col">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3 shrink-0">
                <div>
                  <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                    <HelpCircle className="w-4 h-4 text-indigo-600" />
                    <span>Supported Email Template Parameters</span>
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Use any <code className="px-1 py-0.5 rounded bg-slate-100 text-indigo-700 font-mono">{"{{parameter}}"}</code> inside{" "}
                    <strong>Email Subject Template</strong> or <strong>Rich Text Body Intro</strong>. Click Copy to insert.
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
