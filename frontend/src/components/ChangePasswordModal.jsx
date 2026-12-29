import React, { useState } from "react";
import { apiRequest } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { KeyRound, Eye, EyeOff, AlertTriangle, CheckCircle2, LogOut, X } from "lucide-react";

export default function ChangePasswordModal({ isOpen, forced = false, onClose }) {
  const { updateAuthSession, logout, user } = useAuth();
  const { t } = useLanguage();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  if (!isOpen) return null;

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setSuccessMsg("");

    if (!currentPassword || !newPassword) {
      setError(t("login.fillBothPasswords", "Please fill in your current and new password."));
      return;
    }
    if (newPassword.trim().length < 6) {
      setError(t("login.minPwdLengthError", "New password must be at least 6 characters."));
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(t("login.pwdMismatchError", "New password and confirmation do not match."));
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest("/auth/change-password", "POST", {
        current_password: currentPassword,
        new_password: newPassword,
      });
      updateAuthSession(res);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setSuccessMsg(res.message || t("login.pwdUpdatedSuccess", "Password updated successfully."));
      setTimeout(() => {
        setSuccessMsg("");
        if (onClose) onClose();
      }, 900);
    } catch (err) {
      setError(err.message || t("login.pwdUpdateFailed", "Failed to update password."));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 z-50">
      <div className="bento-card max-w-md w-full p-4 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-indigo-600" />
            <h3 className="text-sm font-bold text-slate-900">
              {t("login.changePasswordTitle", "Change Password")}
            </h3>
          </div>
          {!forced && onClose && (
            <button onClick={onClose} className="text-slate-400 hover:text-slate-600 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {forced && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2 text-xs text-amber-900 font-semibold">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>
              {t(
                "login.mustChangeBanner",
                "Super Admin reset your password. Please set a new personal password to continue."
              )}
            </span>
          </div>
        )}

        <div className="text-[11px] text-slate-500">
          {t("login.accountLabel", "Account")}:{" "}
          <span className="font-bold text-slate-800">{user?.full_name}</span> ({user?.username})
        </div>

        {error && (
          <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">
            {error}
          </div>
        )}

        {successMsg && (
          <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-700 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>{successMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div>
            <label className="block text-slate-700 font-bold mb-1">
              {t("login.currentPassword", "Current Password")}
            </label>
            <div className="relative">
              <input
                type={showPwd ? "text" : "password"}
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full px-3 py-2 pr-9 border border-slate-200 rounded-xl bg-slate-50 focus:bg-white text-xs"
              />
              <button
                type="button"
                onClick={() => setShowPwd(!showPwd)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                {showPwd ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-slate-700 font-bold mb-1">
              {t("login.newPassword", "New Password")}
            </label>
            <input
              type={showPwd ? "text" : "password"}
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder={t("login.minCharsHint", "Minimum 6 characters")}
              className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-slate-50 focus:bg-white text-xs"
            />
          </div>

          <div>
            <label className="block text-slate-700 font-bold mb-1">
              {t("login.confirmPassword", "Confirm New Password")}
            </label>
            <input
              type={showPwd ? "text" : "password"}
              required
              minLength={6}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-slate-50 focus:bg-white text-xs"
            />
          </div>

          <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100">
            {forced ? (
              <button
                type="button"
                onClick={logout}
                className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-rose-600 hover:bg-rose-50 flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{t("signOut", "Sign Out")}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                {t("cancel", "Cancel")}
              </button>
            )}
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs disabled:opacity-60 cursor-pointer"
            >
              {submitting
                ? t("login.updatingBtn", "Updating...")
                : t("login.updatePasswordBtn", "Update Password")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
