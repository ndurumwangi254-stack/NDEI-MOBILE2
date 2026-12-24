import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, Lock, X } from "lucide-react";
import { verifyPortalPin } from "../lib/posService";

const PortalPinModal = ({ open, onClose, onUnlocked }) => {
  const [pin, setPin] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) {
      setPin("");
      setShowPin(false);
      setError(null);
      setBusy(false);
      return;
    }
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 40);
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    const cleaned = pin.trim();
    if (!/^\d{4}$/.test(cleaned)) {
      setError("Enter a 4-digit PIN.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await verifyPortalPin(cleaned);
      if (result.unlocked) {
        setPin("");
        onUnlocked(result.unlockToken || null);
      } else {
        setError("Incorrect 4-digit PIN. Please try again.");
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Incorrect 4-digit PIN. Please try again."
      );
      setPin("");
      inputRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="portal-pin-title"
    >
      <div
        className="w-full max-w-sm bg-white border border-neutral-200 rounded-xl shadow-xl p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-[#0F766E]/10 flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5 text-[#0F766E]" />
            </div>
            <div>
              <h2
                id="portal-pin-title"
                className="font-display text-base font-bold text-[#111315]"
              >
                Unlock Login Portal
              </h2>
              <p className="text-xs text-neutral-500">
                Enter the 4-digit PIN to access Owner &amp; Staff Sign In.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-neutral-400 hover:text-[#111315] rounded-lg hover:bg-neutral-100 transition-colors"
            aria-label="Close PIN prompt"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 leading-relaxed">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="portal-unlock-pin"
              className="block text-xs font-medium text-neutral-700 mb-1.5"
            >
              4-Digit Access PIN
            </label>
            <div className="relative">
              <input
                ref={inputRef}
                id="portal-unlock-pin"
                type={showPin ? "text" : "password"}
                inputMode="numeric"
                pattern="\d{4}"
                maxLength={4}
                autoComplete="off"
                value={pin}
                onChange={(e) => {
                  const digitsOnly = e.target.value.replace(/\D/g, "").slice(0, 4);
                  setPin(digitsOnly);
                  if (error) setError(null);
                }}
                placeholder="••••"
                className="w-full pl-3.5 pr-10 py-3 text-center font-mono text-xl tracking-[0.55em] border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
              />
              <button
                type="button"
                onClick={() => setShowPin((s) => !s)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700"
                aria-label={showPin ? "Hide PIN" : "Show PIN"}
              >
                {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 px-4 rounded-lg border border-neutral-200 text-sm font-medium text-neutral-700 hover:bg-neutral-50 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || pin.length !== 4}
              className="flex-1 py-2.5 px-4 rounded-lg bg-[#0F766E] text-white text-sm font-medium hover:bg-[#0D625B] disabled:opacity-50 transition-colors"
            >
              {busy ? "Checking..." : "Unlock"}
            </button>
          </div>
        </form>

        <p className="text-[11px] text-neutral-500 leading-relaxed text-center">
          Customers can continue browsing the shop website without a PIN.
        </p>
      </div>
    </div>
  );
};

export { PortalPinModal };
