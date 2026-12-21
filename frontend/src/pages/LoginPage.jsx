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
  Warehouse,
  Sparkles,
  Building2,
  Check,
  Mail,
  KeyRound,
  X
} from "lucide-react";

export default function LoginPage() {
  const { login } = useAuth();
  const { language, setLanguage, t } = useLanguage();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [showHelper, setShowHelper] = useState(false);

  // Self-service Temporary Password Reset Modal State
  const [forgotModal, setForgotModal] = useState(false);
  const [forgotIdentifier, setForgotIdentifier] = useState("");
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotError, setForgotError] = useState("");
  const [forgotSuccess, setForgotSuccess] = useState("");
  const [smtpEnabled, setSmtpEnabled] = useState(null);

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
      setForgotError("Please enter your username or registered email address.");
      return;
    }
    setForgotLoading(true);
    try {
      const res = await apiRequest("/auth/forgot-password", "POST", {
        identifier: forgotIdentifier.trim(),
      });
      setForgotSuccess(
        res?.message ||
          "If an active account with a registered email exists, a 15-minute temporary password has been sent."
      );
    } catch (err) {
      setForgotError(err.message || "Could not process password reset.");
    } finally {
      setForgotLoading(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    if (!username.trim() || !password) {
      setError("Please enter both username/email and password.");
      return;
    }

    setLoading(true);
    try {
      await login(username.trim(), password);
    } catch (err) {
      setError(err.message || "Invalid credentials. Please verify your username and password.");
    } finally {
      setLoading(false);
    }
  }

  function fillCredentials(u, p) {
    setUsername(u);
    setPassword(p);
    setError(null);
  }

  return (
    <div className="min-h-[100dvh] bg-[#F8FAFC] flex flex-col justify-center py-10 sm:py-12 px-4 sm:px-6 lg:px-8 relative overflow-hidden">
      {/* Top-Right Language Switcher */}
      <div className="absolute top-4 right-4 z-20">
        <button
          type="button"
          onClick={() => setLanguage(language === "pt" ? "en" : "pt")}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 shadow-2xs text-xs font-bold text-slate-700 cursor-pointer"
        >
          <span>{language === "pt" ? "🇦🇴" : "🇬🇧"}</span>
          <span>{language === "pt" ? "PT" : "EN"}</span>
        </button>
      </div>
      {/* Background Decorative Blur Orbs */}
      <div className="absolute top-0 -left-20 w-80 h-80 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none"></div>
      <div className="absolute bottom-0 -right-20 w-80 h-80 bg-blue-500/10 rounded-full blur-3xl pointer-events-none"></div>

      <div className="sm:mx-auto sm:w-full sm:max-w-md relative z-10">
        {/* Brand Header */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-20 h-20 rounded-2xl bg-white border border-slate-200/90 shadow-md shadow-slate-200/50 p-2.5 mb-3.5 hover:scale-105 transition-transform duration-300">
            <img
              src="/Logo.PNG"
              alt="Amaldina Logo"
              className="w-full h-full object-contain"
            />
          </div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight sm:text-3xl">
            Amaldina • Alisons Pharma
          </h1>
          <p className="mt-1 text-xs text-indigo-700 font-bold tracking-wider uppercase">
            {t("login.portalBadge", "Multi-Warehouse Inventory & Audit Portal • Angola")}
          </p>
          <div className="mt-2.5 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 text-slate-600 text-[11px] font-semibold border border-slate-200/80">
            <Building2 className="w-3.5 h-3.5 text-indigo-600" />
            <span>Amaldina Comércio Geral, Lda</span>
          </div>
        </div>

        {/* Login Card */}
        <div className="bg-white py-8 px-6 shadow-xl shadow-slate-200/60 rounded-3xl sm:px-10 border border-slate-200/90">
          <div className="mb-6">
            <h2 className="text-base font-bold text-slate-900">{t("login.signInTitle", "Sign in to your account")}</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t("login.signInSubtitle", "Enter your assigned staff or supervisor credentials")}
            </p>
          </div>

          {error && (
            <div className="mb-5 p-3.5 rounded-xl bg-rose-50 border border-rose-200 flex items-start gap-3 text-xs text-rose-700 animate-fadeIn">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div className="font-semibold leading-relaxed">{error}</div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-[11px] font-black text-slate-700 uppercase tracking-wider mb-1.5">
                {t("login.usernameLabel", "Username or Email")}
              </label>
              <div className="relative rounded-xl shadow-2xs">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                  <User className="w-4 h-4" />
                </div>
                <input
                  type="text"
                  autoComplete="username"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. venkatesh.j or superadmin"
                  className="block w-full pl-10 pr-3.5 py-2.5 text-xs border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 text-slate-900 placeholder:text-slate-400 transition-all bg-slate-50 focus:bg-white"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-[11px] font-black text-slate-700 uppercase tracking-wider">
                  {t("login.passwordLabel", "Password")}
                </label>
                <button
                  type="button"
                  onClick={openForgotModal}
                  className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                >
                  {t("login.forgotPassword", "Forgot Password?")}
                </button>
              </div>
              <div className="relative rounded-xl shadow-2xs">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                  <Lock className="w-4 h-4" />
                </div>
                <input
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="block w-full pl-10 pr-10 py-2.5 text-xs border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 text-slate-900 placeholder:text-slate-400 transition-all bg-slate-50 focus:bg-white"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  defaultChecked
                  className="w-3.5 h-3.5 text-indigo-600 rounded-sm border-slate-300 focus:ring-indigo-500"
                />
                <span className="text-xs text-slate-600 font-medium">
                  {t("login.keepMeSignedIn", "Keep me signed in")}
                </span>
              </label>
              <button
                type="button"
                onClick={() => setShowHelper(!showHelper)}
                className="text-xs text-indigo-600 hover:text-indigo-800 font-bold cursor-pointer"
              >
                {showHelper
                  ? t("login.hideAccounts", "Hide accounts")
                  : t("login.needHint", "Need credentials hint?")}
              </button>
            </div>

            {showHelper && (
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 text-xs text-slate-700 space-y-2 animate-fadeIn">
                <div className="font-bold text-slate-900 flex items-center gap-1.5 text-[11px]">
                  <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                  <span>{t("login.standardAccounts", "Standard Initial Accounts:")}</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => fillCredentials("venkatesh.j", "admin123")}
                    className="p-2 rounded-xl bg-white border border-slate-200 hover:border-indigo-300 text-left cursor-pointer transition-colors shadow-2xs"
                  >
                    <div className="font-bold text-indigo-900">Venkatesh Joshi</div>
                    <div className="text-[10px] text-slate-500">Mulemba Supervisor</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => fillCredentials("superadmin", "admin123")}
                    className="p-2 rounded-xl bg-white border border-slate-200 hover:border-indigo-300 text-left cursor-pointer transition-colors shadow-2xs"
                  >
                    <div className="font-bold text-indigo-900">Super Admin</div>
                    <div className="text-[10px] text-slate-500">Master Owner</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => fillCredentials("hq.admin", "admin123")}
                    className="p-2 rounded-xl bg-white border border-slate-200 hover:border-indigo-300 text-left cursor-pointer transition-colors shadow-2xs"
                  >
                    <div className="font-bold text-indigo-900">Dr. Amilcar</div>
                    <div className="text-[10px] text-slate-500">HQ Angola Director</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => fillCredentials("carlos.m", "admin123")}
                    className="p-2 rounded-xl bg-white border border-slate-200 hover:border-indigo-300 text-left cursor-pointer transition-colors shadow-2xs"
                  >
                    <div className="font-bold text-indigo-900">Carlos Mendes</div>
                    <div className="text-[10px] text-slate-500">Carton Floor Staff</div>
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full mt-2 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 shadow-md shadow-indigo-600/20 transition-all disabled:opacity-60 cursor-pointer"
            >
              {loading ? (
                <>
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                  <span>{t("login.authenticating", "Authenticating...")}</span>
                </>
              ) : (
                <>
                  <span>{t("login.signInBtn", "Sign In to Portal")}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </form>

          {/* Security Features Info */}
          <div className="mt-6 pt-5 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>{t("login.rbacGuarded", "Dynamic RBAC Guarded")}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-indigo-600" />
              <span>{t("login.threeWarehouses", "3 Angola Warehouses")}</span>
            </div>
          </div>
        </div>

        {/* Footer */}
        <p className="mt-6 text-center text-xs text-slate-400">
          Amaldina Comércio Geral, Lda • Alisons WMS • Luanda & Benguela, Angola
        </p>
      </div>

      {/* Self-Service Email Temporary Password Modal */}
      {forgotModal && (
        <div className="fixed inset-0 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-indigo-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  {t("login.forgotTitle", "Reset Password via Email")}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setForgotModal(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              {t(
                "login.forgotSubtitle",
                "Enter your username or registered email to receive a 15-minute single-use temporary password."
              )}
            </p>

            {smtpEnabled === false && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-semibold leading-relaxed">
                {t(
                  "login.smtpPendingNotice",
                  "Self-service email reset is ready, awaiting SMTP configuration. Please contact Super Admin for an Emergency Password Reset."
                )}
              </div>
            )}

            {forgotError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">
                {forgotError}
              </div>
            )}

            {forgotSuccess && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 flex items-start gap-2">
                <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>{forgotSuccess}</span>
              </div>
            )}

            <form onSubmit={handleForgotSubmit} className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-black text-slate-700 uppercase tracking-wider mb-1">
                  {t("login.usernameLabel", "Username or Email")}
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={forgotIdentifier}
                    onChange={(e) => setForgotIdentifier(e.target.value)}
                    placeholder="e.g. venkatesh.j@amaldina.com"
                    className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl bg-slate-50 focus:bg-white text-xs"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setForgotModal(false)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  {t("cancel", "Cancel")}
                </button>
                <button
                  type="submit"
                  disabled={forgotLoading || smtpEnabled === false}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs disabled:opacity-50 cursor-pointer"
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
