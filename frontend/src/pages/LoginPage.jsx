import React, { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { apiRequest } from "../services/api";
import {
  Lock,
  User,
  Eye,
  EyeOff,
  AlertCircle,
  ArrowRight,
  ShieldCheck,
  Building2,
  Warehouse,
  Check,
  Mail,
  KeyRound,
  Globe,
  X,
} from "lucide-react";

export default function LoginPage() {
  const { login } = useAuth();
  const { language, setLanguage, t } = useLanguage();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  // Self-service Temporary Password Reset Modal State
  const [forgotModal, setForgotModal] = useState(false);
  const [forgotIdentifier, setForgotIdentifier] = useState("");
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotError, setForgotError] = useState("");
  const [forgotSuccess, setForgotSuccess] = useState("");
  const [smtpEnabled, setSmtpEnabled] = useState(null);

  const isPt = language === "pt";

  async function openForgotModal() {
    setForgotModal(true);
    setForgotIdentifier(username.trim());
    setForgotError("");
    setForgotSuccess("");
    try {
      const cfg = await apiRequest("/auth/reset-config");
      setSmtpEnabled(Boolean(cfg?.email_reset_enabled));
    } catch {
      setSmtpEnabled(false);
    }
  }

  async function handleForgotSubmit(e) {
    e.preventDefault();
    setForgotError("");
    setForgotSuccess("");
    if (!forgotIdentifier.trim()) {
      setForgotError(t("login.emptyIdentifier", "Please enter your username or registered email address."));
      return;
    }
    setForgotLoading(true);
    try {
      const res = await apiRequest("/auth/forgot-password", "POST", {
        identifier: forgotIdentifier.trim(),
      });
      setForgotSuccess(
        res?.message ||
          t(
            "login.forgotSuccessFallback",
            "If an active account with a registered email exists, a 15-minute temporary password has been sent."
          )
      );
    } catch (err) {
      setForgotError(err.message || t("login.forgotErrorFallback", "Could not process password reset."));
    } finally {
      setForgotLoading(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    if (!username.trim() || !password) {
      setError(t("login.emptyCredentials", "Please enter both username/email and password."));
      return;
    }

    setLoading(true);
    try {
      await login(username.trim(), password);
    } catch (err) {
      setError(
        err.message ||
          t("login.invalidCredentials", "Invalid credentials. Please verify your username and password.")
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-[100dvh] bg-[#FAF8FF] text-[#1A1B23] grid grid-cols-1 lg:grid-cols-12">
      {/* Left Executive Context Panel */}
      <aside className="lg:col-span-5 bg-[#0F172A] text-[#F8FAFC] border-b lg:border-b-0 lg:border-r border-[#334155] p-6 sm:p-8 lg:p-10 flex flex-col justify-between gap-8">
        {/* Brand Lockup */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg overflow-hidden bg-white/95 border border-[#334155] flex items-center justify-center shrink-0">
              <img src="/app-logo.png" alt="Amaldina Logo" className="w-full h-full object-contain" />
            </div>
            <div className="flex flex-col">
              <span className="font-headline text-base sm:text-lg font-semibold text-white leading-tight">
                Amaldina • Alisons Pharma
              </span>
              <span className="font-mono text-xs text-[#C4C5D7] tracking-wider">ALISONS IMS</span>
            </div>
          </div>
        </div>

        {/* Portal Positioning & Architectural Spec Cards */}
        <div className="flex flex-col gap-6 my-auto py-4">
          <div className="flex flex-col gap-3">
            <div className="inline-flex items-center gap-1.5 self-start px-3 py-1 rounded bg-[#1E293B] border border-[#334155]">
              <Building2 className="w-3.5 h-3.5 text-[#B7C4FF]" />
              <span className="text-xs font-bold text-white">Amaldina Comércio Geral, Lda</span>
            </div>
            <h1 className="font-headline text-2xl sm:text-4xl font-semibold text-white leading-tight tracking-tight">
              {t("login.portalHeadline", "Multi-Warehouse Inventory & Audit Portal")}
            </h1>
            <p className="text-sm text-[#C4C5D7] leading-relaxed max-w-prose">
              {isPt
                ? "Governação centralizada de stock farmacêutico, rastreabilidade de lotes FEFO e contagem física em tempo real nos armazéns de Angola."
                : "Centralized pharmaceutical stock governance, FEFO batch traceability, and real-time floor counting across Angola distribution hubs."}
            </p>
          </div>

          <div className="flex flex-col gap-3">
            <div className="p-4 rounded-lg bg-[#1E293B] border border-[#334155] flex items-start gap-3">
              <div className="w-9 h-9 rounded bg-[#0F172A] border border-[#334155] flex items-center justify-center text-[#B7C4FF] shrink-0">
                <Warehouse className="w-4 h-4" />
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="font-headline text-sm font-semibold text-white">
                  {t("login.threeWarehouses", "3 Angola Warehouses")}
                </span>
                <span className="text-xs text-[#C4C5D7] leading-relaxed">
                  {isPt
                    ? "Visibilidade consolidada nos armazéns de Mulemba, Palanca e Lobito."
                    : "Consolidated visibility across Mulemba, Palanca, and Lobito distribution hubs."}
                </span>
              </div>
            </div>

            <div className="p-4 rounded-lg bg-[#1E293B] border border-[#334155] flex items-start gap-3">
              <div className="w-9 h-9 rounded bg-[#0F172A] border border-[#334155] flex items-center justify-center text-[#B7C4FF] shrink-0">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="font-headline text-sm font-semibold text-white">
                  {t("login.rbacGuarded", "Dynamic RBAC Guarded")}
                </span>
                <span className="text-xs text-[#C4C5D7] leading-relaxed">
                  {isPt
                    ? "Autorização granular por módulo, sessões por armazém e registos completos de auditoria."
                    : "Granular module authorization, warehouse-scoped sessions, and full API audit logs."}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Attribution Footer */}
        <footer className="pt-4 border-t border-[#334155] flex flex-col gap-1">
          <p className="text-xs text-[#C4C5D7]">
            Amaldina Comércio Geral, Lda • Alisons IMS • Luanda &amp; Benguela, Angola
          </p>
          <p className="font-mono text-xs text-[#94A3B8]">
            {t("login.developedBy", "Developed by VDAJ Services LLP for Amaldina Lda")}
          </p>
        </footer>
      </aside>

      {/* Right Authentication Workspace */}
      <main className="lg:col-span-7 bg-[#FAF8FF] p-6 sm:p-8 lg:p-10 flex flex-col justify-between gap-6">
        {/* Top Utility Bar */}
        <div className="flex items-center justify-end">
          <button
            type="button"
            onClick={() => setLanguage(isPt ? "en" : "pt")}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-[#F3F2FE] border border-[#C4C5D7] hover:border-[#0037B0] font-mono text-xs font-semibold text-[#1A1B23] transition-colors cursor-pointer"
            title={isPt ? "Mudar idioma para Inglês (EN)" : "Switch language to Portuguese (PT)"}
          >
            <Globe className="w-3.5 h-3.5 text-[#434655]" />
            <span>{isPt ? "PT" : "EN"}</span>
          </button>
        </div>

        {/* Centered Sign-In Card */}
        <div className="w-full max-w-md mx-auto my-auto flex flex-col gap-5">
          <section className="p-6 sm:p-8 rounded-lg bg-white border border-[#C4C5D7] flex flex-col gap-6 shadow-xs">
            <header className="flex flex-col gap-1">
              <h2 className="font-headline text-2xl font-semibold text-[#1A1B23]">
                {t("login.signInTitle", "Sign in to your account")}
              </h2>
              <p className="text-sm text-[#434655]">
                {t("login.signInSubtitle", "Enter your assigned staff or supervisor credentials")}
              </p>
            </header>

            {error && (
              <div className="p-3 rounded-lg bg-[#FFDAD6] border border-[#BA1A1A] flex items-start gap-2.5 text-xs text-[#93000A]">
                <AlertCircle className="w-4 h-4 text-[#BA1A1A] shrink-0 mt-0.5" />
                <div className="font-semibold leading-relaxed">{error}</div>
              </div>
            )}

            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
              {/* Username or Email */}
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-[#434655]">
                  {t("login.usernameLabel", "Username or Email")}
                </label>
                <div className="relative flex items-center">
                  <User className="w-4 h-4 text-[#434655] absolute left-3 pointer-events-none" />
                  <input
                    type="text"
                    autoComplete="username"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={t("login.usernamePlaceholder", "e.g. viren.j or user@amaldina.com")}
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-lg bg-[#F3F2FE] border border-[#C4C5D7] text-sm text-[#1A1B23] placeholder:text-[#747686] focus:bg-white focus:border-[#0037B0] focus:ring-1 focus:ring-[#0037B0] focus:outline-none transition-colors"
                  />
                </div>
              </div>

              {/* Password */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold uppercase tracking-wider text-[#434655]">
                    {t("login.passwordLabel", "Password")}
                  </label>
                  <button
                    type="button"
                    onClick={openForgotModal}
                    className="text-xs font-semibold text-[#0037B0] hover:underline cursor-pointer"
                  >
                    {t("login.forgotPassword", "Forgot Password?")}
                  </button>
                </div>
                <div className="relative flex items-center">
                  <Lock className="w-4 h-4 text-[#434655] absolute left-3 pointer-events-none" />
                  <input
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t("login.passwordPlaceholder", "Enter your password")}
                    className="w-full pl-10 pr-10 py-2.5 rounded-lg bg-[#F3F2FE] border border-[#C4C5D7] text-sm text-[#1A1B23] placeholder:text-[#747686] focus:bg-white focus:border-[#0037B0] focus:ring-1 focus:ring-[#0037B0] focus:outline-none transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute right-2.5 p-1 rounded text-[#434655] hover:text-[#1A1B23] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Keep me signed in */}
              <label className="inline-flex items-center gap-2 cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  defaultChecked
                  className="w-4 h-4 rounded-sm border-[#C4C5D7] text-[#0037B0] focus:ring-[#0037B0]"
                />
                <span className="text-xs text-[#1A1B23] font-medium">
                  {t("login.keepMeSignedIn", "Keep me signed in")}
                </span>
              </label>

              {/* Primary Submit CTA */}
              <button
                type="submit"
                disabled={loading}
                className="w-full mt-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-[#0037B0] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer"
              >
                {loading ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>{t("login.authenticating", "Authenticating...")}</span>
                  </>
                ) : (
                  <>
                    <span>{t("login.signInBtn", "Sign In to Portal")}</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          </section>

          {/* Bottom Security & Scope Strip */}
          <div className="flex flex-wrap items-center justify-center gap-6 text-xs font-bold text-[#434655]">
            <div className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#15803D]" />
              <span>{t("login.rbacGuarded", "Dynamic RBAC Guarded")}</span>
            </div>
            <div className="inline-flex items-center gap-1.5">
              <Warehouse className="w-4 h-4 text-[#0037B0]" />
              <span>{t("login.threeWarehouses", "3 Angola Warehouses")}</span>
            </div>
          </div>
        </div>

        {/* Bottom Spacer for Vertical Balance */}
        <div className="flex items-center justify-end">
          <span className="font-mono text-xs text-[#434655]">TLS 1.3 • Session Protected</span>
        </div>
      </main>

      {/* Self-Service Email Temporary Password Modal */}
      {forgotModal && (
        <div className="fixed inset-0 bg-[#0F172A]/50 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg max-w-md w-full p-6 shadow-2xl border border-[#C4C5D7] space-y-4">
            <div className="flex items-center justify-between border-b border-[#E2E1ED] pb-3">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#0037B0]" />
                <h3 className="font-headline text-sm font-bold text-[#1A1B23]">
                  {t("login.forgotTitle", "Reset Password via Email")}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setForgotModal(false)}
                className="text-[#434655] hover:text-[#1A1B23] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-[#434655] leading-relaxed">
              {t(
                "login.forgotSubtitle",
                "Enter your username or registered email to receive a 15-minute single-use temporary password."
              )}
            </p>

            {smtpEnabled === false && (
              <div className="p-3 rounded-lg bg-[#FEF3C7] border border-[#B45309]/40 text-xs text-[#78350F] font-semibold leading-relaxed">
                {t(
                  "login.smtpPendingNotice",
                  "Self-service email reset is ready, awaiting SMTP configuration. Please contact Super Admin for an Emergency Password Reset."
                )}
              </div>
            )}

            {forgotError && (
              <div className="p-3 rounded-lg bg-[#FFDAD6] border border-[#BA1A1A] text-xs font-semibold text-[#93000A]">
                {forgotError}
              </div>
            )}

            {forgotSuccess && (
              <div className="p-3 rounded-lg bg-[#DCFCE7] border border-[#15803D] text-xs font-semibold text-[#14532D] flex items-start gap-2">
                <Check className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                <span>{forgotSuccess}</span>
              </div>
            )}

            <form onSubmit={handleForgotSubmit} className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-[#434655] uppercase tracking-wider mb-1">
                  {t("login.usernameLabel", "Username or Email")}
                </label>
                <div className="relative flex items-center">
                  <Mail className="w-4 h-4 text-[#434655] absolute left-3 pointer-events-none" />
                  <input
                    type="text"
                    required
                    value={forgotIdentifier}
                    onChange={(e) => setForgotIdentifier(e.target.value)}
                    placeholder={t("login.emailPlaceholder", "e.g. user@amaldina.com")}
                    className="w-full pl-9 pr-3 py-2 border border-[#C4C5D7] rounded-lg bg-[#F3F2FE] focus:bg-white focus:border-[#0037B0] focus:outline-none text-xs text-[#1A1B23]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E2E1ED]">
                <button
                  type="button"
                  onClick={() => setForgotModal(false)}
                  className="px-3.5 py-2 rounded-lg border border-[#C4C5D7] text-xs font-semibold text-[#434655] hover:bg-[#F3F2FE] cursor-pointer"
                >
                  {t("cancel", "Cancel")}
                </button>
                <button
                  type="submit"
                  disabled={forgotLoading || smtpEnabled === false}
                  className="px-4 py-2 rounded-lg bg-[#0037B0] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {forgotLoading
                    ? t("login.sendingBtn", "Sending...")
                    : t("login.sendTempPassword", "Send Temporary Password")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
