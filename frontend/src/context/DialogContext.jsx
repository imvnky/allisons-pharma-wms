import React, { createContext, useContext, useState, useRef, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { useLanguage } from "./LanguageContext";
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Info,
  X,
  HelpCircle,
} from "lucide-react";

const DialogContext = createContext();

const TONE_STYLES = {
  primary: {
    iconBg: "bg-indigo-50 text-indigo-600 border-indigo-200",
    btn: "bg-indigo-600 hover:bg-indigo-700 text-white",
    toast: "bg-white border-indigo-200 text-slate-900",
    toastBar: "bg-indigo-600",
    Icon: Info,
  },
  success: {
    iconBg: "bg-emerald-50 text-emerald-600 border-emerald-200",
    btn: "bg-emerald-600 hover:bg-emerald-700 text-white",
    toast: "bg-white border-emerald-200 text-slate-900",
    toastBar: "bg-emerald-600",
    Icon: CheckCircle2,
  },
  warning: {
    iconBg: "bg-amber-50 text-amber-600 border-amber-200",
    btn: "bg-amber-600 hover:bg-amber-700 text-white",
    toast: "bg-white border-amber-200 text-slate-900",
    toastBar: "bg-amber-500",
    Icon: AlertTriangle,
  },
  danger: {
    iconBg: "bg-rose-50 text-rose-600 border-rose-200",
    btn: "bg-rose-600 hover:bg-rose-700 text-white",
    toast: "bg-white border-rose-200 text-slate-900",
    toastBar: "bg-rose-600",
    Icon: XCircle,
  },
};

export function DialogProvider({ children }) {
  const { t } = useLanguage();
  const [toasts, setToasts] = useState([]);
  const [activeDialog, setActiveDialog] = useState(null);
  const [inputValue, setInputValue] = useState("");
  const queueRef = useRef([]);
  const activeRef = useRef(null);
  const toastIdRef = useRef(1);

  const pumpQueue = useCallback(() => {
    if (activeRef.current || queueRef.current.length === 0) return;
    const next = queueRef.current.shift();
    activeRef.current = next;
    setInputValue(next.defaultValue || "");
    setActiveDialog(next);
  }, []);

  const closeActive = useCallback(
    (confirmed) => {
      const current = activeRef.current;
      if (!current) return;
      activeRef.current = null;
      setActiveDialog(null);
      if (current.kind === "confirm" && current.withInput) {
        current.resolve({ confirmed, value: confirmed ? inputValue : "" });
      } else {
        current.resolve(confirmed);
      }
      setTimeout(pumpQueue, 10);
    },
    [inputValue, pumpQueue]
  );

  useEffect(() => {
    if (!activeDialog) return;
    function onKeyDown(e) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeActive(false);
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [activeDialog, closeActive]);

  useEffect(() => {
    function handleUnauthorized() {
      queueRef.current = [];
      if (activeRef.current) {
        const current = activeRef.current;
        activeRef.current = null;
        setActiveDialog(null);
        current.resolve(current.kind === "confirm" && current.withInput ? { confirmed: false, value: "" } : false);
      }
    }
    window.addEventListener("allisons:unauthorized", handleUnauthorized);
    return () => window.removeEventListener("allisons:unauthorized", handleUnauthorized);
  }, []);

  const enqueueDialog = useCallback(
    (spec) =>
      new Promise((resolve) => {
        queueRef.current.push({ ...spec, resolve });
        pumpQueue();
      }),
    [pumpQueue]
  );

  const showConfirm = useCallback(
    (optionsOrMessage, toneFallback = "primary") => {
      const opts =
        typeof optionsOrMessage === "string"
          ? { message: optionsOrMessage, tone: toneFallback }
          : optionsOrMessage || {};
      return enqueueDialog({
        kind: "confirm",
        tone: opts.tone || "primary",
        title: opts.title || t("dialog.confirmTitle", "Please Confirm"),
        message: opts.message || "",
        confirmLabel: opts.confirmLabel || t("common.confirm", "Confirm"),
        cancelLabel: opts.cancelLabel || t("common.cancel", "Cancel"),
        withInput: Boolean(opts.withInput),
        inputLabel: opts.inputLabel || t("common.reason", "Reason"),
        inputPlaceholder: opts.inputPlaceholder || "",
        defaultValue: opts.defaultValue || "",
      });
    },
    [enqueueDialog, t]
  );

  const showAlert = useCallback(
    (optionsOrMessage, toneFallback = "warning") => {
      const opts =
        typeof optionsOrMessage === "string"
          ? { message: optionsOrMessage, tone: toneFallback }
          : optionsOrMessage || {};
      return enqueueDialog({
        kind: "alert",
        tone: opts.tone || "warning",
        title: opts.title || t("dialog.noticeTitle", "System Notice"),
        message: opts.message || "",
        confirmLabel: opts.confirmLabel || t("dialog.okBtn", "OK"),
      });
    },
    [enqueueDialog, t]
  );

  const pushToast = useCallback((tone, message, durationMs) => {
    const id = toastIdRef.current++;
    const ttl = durationMs ?? (tone === "danger" || tone === "warning" ? 6000 : 4200);
    setToasts((prev) => [...prev.slice(-3), { id, tone, message: String(message || "") }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, ttl);
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const toast = {
    success: (msg, ms) => pushToast("success", msg, ms),
    error: (msg, ms) => pushToast("danger", msg, ms),
    warning: (msg, ms) => pushToast("warning", msg, ms),
    info: (msg, ms) => pushToast("primary", msg, ms),
  };

  const activeStyle = activeDialog ? TONE_STYLES[activeDialog.tone] || TONE_STYLES.primary : null;
  const ActiveIcon = activeDialog
    ? activeDialog.kind === "confirm" && activeDialog.tone === "primary"
      ? HelpCircle
      : activeStyle.Icon
    : null;

  return (
    <DialogContext.Provider value={{ toast, showConfirm, showAlert }}>
      {children}

      {/* Top-Right Non-Blocking Toast Stack */}
      {typeof document !== "undefined" &&
        toasts.length > 0 &&
        createPortal(
          <div
            aria-live="polite"
            className="fixed top-4 inset-x-3 sm:inset-x-auto sm:right-4 z-[10010] flex flex-col gap-2.5 sm:max-w-sm sm:w-full pointer-events-none"
          >
            {toasts.map((item) => {
              const st = TONE_STYLES[item.tone] || TONE_STYLES.primary;
              const ToastIcon = st.Icon;
              return (
                <div
                  key={item.id}
                  className={`pointer-events-auto relative overflow-hidden rounded-2xl border shadow-xl px-3.5 py-3 flex items-start gap-2.5 text-xs animate-slideDown ${st.toast}`}
                >
                  <span className={`absolute left-0 top-0 bottom-0 w-1 ${st.toastBar}`} />
                  <div className={`w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 ${st.iconBg}`}>
                    <ToastIcon className="w-3.5 h-3.5" />
                  </div>
                  <div className="flex-1 min-w-0 font-semibold text-slate-800 leading-relaxed whitespace-pre-line break-words">
                    {item.message}
                  </div>
                  <button
                    type="button"
                    onClick={() => dismissToast(item.id)}
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 shrink-0 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>,
          document.body
        )}

      {/* Branded Confirm / Alert Modal */}
      {typeof document !== "undefined" &&
        activeDialog &&
        createPortal(
          <div
            className="fixed inset-0 z-[10008] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => closeActive(false)}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                closeActive(true);
              }}
              className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4 animate-fadeIn"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start gap-3">
                <div
                  className={`w-10 h-10 rounded-2xl border flex items-center justify-center shrink-0 ${activeStyle.iconBg}`}
                >
                  <ActiveIcon className="w-5 h-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="text-sm font-black text-slate-900 leading-snug">
                    {activeDialog.title}
                  </h3>
                  <p className="text-xs text-slate-600 mt-1.5 leading-relaxed whitespace-pre-line break-words">
                    {activeDialog.message}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => closeActive(false)}
                  className="text-slate-400 hover:text-slate-600 p-1 rounded-lg hover:bg-slate-100 shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {activeDialog.kind === "confirm" && activeDialog.withInput && (
                <div className="pt-1">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {activeDialog.inputLabel}
                  </label>
                  <input
                    type="text"
                    autoFocus
                    value={inputValue}
                    onChange={(e) => setInputValue(e.target.value)}
                    placeholder={activeDialog.inputPlaceholder}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-slate-50 focus:bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                  />
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                {activeDialog.kind === "confirm" && (
                  <button
                    type="button"
                    onClick={() => closeActive(false)}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                  >
                    {activeDialog.cancelLabel}
                  </button>
                )}
                <button
                  type="submit"
                  autoFocus={!activeDialog.withInput}
                  className={`px-4 py-2 rounded-xl text-xs font-bold shadow-xs transition-colors cursor-pointer ${activeStyle.btn}`}
                >
                  {activeDialog.confirmLabel}
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}
    </DialogContext.Provider>
  );
}

export function useDialog() {
  return useContext(DialogContext);
}
