import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, Lock, X } from "lucide-react";
import { verifyPortalPin } from "../lib/posService";

const PortalPinModal = ({ open, onClose, onUnlocked }) => {
  const [pin, setPin] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const inputRef = useRef(null);

  const verifyingRef = useRef(false);

  useEffect(() => {
    if (!open) {
      setPin("");
      setShowPin(false);
      setError(null);
      setBusy(false);
      verifyingRef.current = false;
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

  const verifyPin = async (candidate) => {
    const cleaned = candidate.trim();
    if (!/^\d{4}$/.test(cleaned) || verifyingRef.current) {
      return;
    }
    verifyingRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await verifyPortalPin(cleaned);
      if (result.unlocked) {
        setPin("");
        onUnlocked(result.unlockToken || null);
      } else {
        setError("Incorrect 4-digit PIN. Please try again.");
        setPin("");
        window.setTimeout(() => inputRef.current?.focus(), 0);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Incorrect 4-digit PIN. Please try again."
      );
      setPin("");
      window.setTimeout(() => inputRef.current?.focus(), 0);
    } finally {
      verifyingRef.current = false;
      setBusy(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (/^\d{4}$/.test(pin.trim())) {
      void verifyPin(pin);
    } else {
      setError("Enter a 4-digit PIN.");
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
                Enter the 4-digit PIN to automatically open Owner &amp; Staff Sign In.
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
                disabled={busy}
                value={pin}
                onChange={(e) => {
                  const digitsOnly = e.target.value.replace(/\D/g, "").slice(0, 4);
                  setPin(digitsOnly);
                  if (error) setError(null);
                  if (digitsOnly.length === 4) {
                    void verifyPin(digitsOnly);
                  }
                }}
                placeholder="••••"
                className="w-full pl-3.5 pr-10 py-3 text-center font-mono text-xl tracking-[0.55em] border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E] disabled:bg-neutral-50 disabled:opacity-70"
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
            {busy && (
              <p className="mt-2 text-xs text-[#0F766E] text-center font-medium">
                Checking PIN...
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 px-4 rounded-lg border border-neutral-200 text-sm font-medium text-neutral-700 hover:bg-neutral-50 transition-colors"
          >
            Cancel
          </button>
        </form>

        <p className="text-[11px] text-neutral-500 leading-relaxed text-center">
          Customers can continue browsing the shop website without a PIN.
        </p>
      </div>
    </div>
  );
};

export { PortalPinModal };
