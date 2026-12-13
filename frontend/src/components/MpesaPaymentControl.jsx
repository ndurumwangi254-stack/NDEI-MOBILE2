import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, RefreshCw, Smartphone, XCircle } from "lucide-react";
import {
  checkMpesaStkStatus,
  fetchMpesaIntegrationStatus,
  formatKES,
  initiateMpesaStkPush
} from "../lib/posService";
const MpesaPaymentControl = ({
  amount,
  phone,
  onPhoneChange,
  mpesaRef,
  onMpesaRefChange,
  accountReference,
  transactionDesc,
  contextType,
  referenceId,
  disabled = false,
  onPaymentConfirmed
}) => {
  const [darajaStatus, setDarajaStatus] = useState(null);
  const [stkState, setStkState] = useState("idle");
  const [checkoutId, setCheckoutId] = useState(null);
  const [sentToPhone, setSentToPhone] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [confirmedReceipt, setConfirmedReceipt] = useState("");
  const [checkingNow, setCheckingNow] = useState(false);
  const pollTimerRef = useRef(null);
  const pollAttemptsRef = useRef(0);
  const confirmedFiredRef = useRef(null);
  const onPaymentConfirmedRef = useRef(onPaymentConfirmed);
  onPaymentConfirmedRef.current = onPaymentConfirmed;
  useEffect(() => {
    let mounted = true;
    fetchMpesaIntegrationStatus().then((res) => {
      if (mounted) setDarajaStatus(res);
    }).catch(() => {
    });
    return () => {
      mounted = false;
    };
  }, []);
  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);
  useEffect(() => {
    return () => {
      stopPolling();
    };
  }, [stopPolling]);
  const pollOnce = useCallback(
    async (reqId) => {
      try {
        const res = await checkMpesaStkStatus(reqId);
        if (res.status === "paid") {
          stopPolling();
          const receipt = res.mpesaReceiptNumber || mpesaRef || "MPESA-PAID";
          setStkState("paid");
          setConfirmedReceipt(receipt);
          setStatusMessage(
            `M-Pesa confirmed ${formatKES(res.amount)} from ${res.phone}. Code: ${receipt}`
          );
          onMpesaRefChange(receipt);
          if (confirmedFiredRef.current !== reqId) {
            confirmedFiredRef.current = reqId;
            onPaymentConfirmedRef.current?.(receipt);
          }
          return true;
        }
        if (res.status === "cancelled") {
          stopPolling();
          setStkState("cancelled");
          setStatusMessage(res.resultDesc || "Customer cancelled the M-Pesa PIN prompt.");
          return true;
        }
        if (res.status === "failed") {
          stopPolling();
          setStkState("failed");
          setStatusMessage(res.resultDesc || "M-Pesa payment failed. Please try again.");
          return true;
        }
        setStatusMessage(
          res.resultDesc || `Waiting for customer (${res.phone}) to enter M-Pesa PIN...`
        );
        return false;
      } catch (err) {
        setStatusMessage(
          err instanceof Error ? err.message : "Unable to check M-Pesa confirmation yet."
        );
        return false;
      }
    },
    [mpesaRef, onMpesaRefChange, stopPolling]
  );
  const handleSendStkPrompt = async () => {
    if (disabled || amount <= 0) return;
    if (!phone.trim()) {
      setStkState("failed");
      setStatusMessage("Enter the customer\u2019s Safaricom M-Pesa phone number first (e.g. 0712345678).");
      return;
    }
    stopPolling();
    setStkState("sending");
    setStatusMessage("Sending M-Pesa prompt to customer phone...");
    setConfirmedReceipt("");
    confirmedFiredRef.current = null;
    try {
      const init = await initiateMpesaStkPush({
        phone: phone.trim(),
        amount,
        accountReference,
        transactionDesc,
        contextType,
        referenceId
      });
      setCheckoutId(init.checkoutRequestId);
      setSentToPhone(init.phone);
      setStkState("waiting");
      setStatusMessage(
        `${init.customerMessage} Ask client to enter their M-Pesa PIN for ${formatKES(init.amount)}.`
      );
      pollAttemptsRef.current = 0;
      pollTimerRef.current = window.setInterval(async () => {
        pollAttemptsRef.current += 1;
        const finished = await pollOnce(init.checkoutRequestId);
        if (!finished && pollAttemptsRef.current >= 24) {
          stopPolling();
          setStatusMessage(
            'Still awaiting PIN confirmation. Tap "Check Status" once customer completes payment, or enter their M-Pesa SMS code below.'
          );
        }
      }, 3500);
    } catch (err) {
      setStkState("failed");
      setStatusMessage(err instanceof Error ? err.message : "Failed to trigger M-Pesa prompt.");
    }
  };
  const handleManualCheck = async () => {
    if (!checkoutId || checkingNow) return;
    setCheckingNow(true);
    try {
      await pollOnce(checkoutId);
    } finally {
      setCheckingNow(false);
    }
  };
  const handleResetPrompt = () => {
    stopPolling();
    setStkState("idle");
    setCheckoutId(null);
    setStatusMessage("");
    setConfirmedReceipt("");
  };
  const isWaitingOrSending = stkState === "sending" || stkState === "waiting";
  return <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Smartphone className="w-4 h-4 text-[#0F766E]" />
          <span className="text-xs font-semibold text-[#111315]">
            M-Pesa STK Push (Client Phone Prompt)
          </span>
        </div>
        {darajaStatus && <span
    className={`text-[10px] font-mono px-2 py-0.5 rounded border ${darajaStatus.configured ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-amber-50 text-amber-800 border-amber-200"}`}
  >
            {darajaStatus.configured ? `${darajaStatus.env.toUpperCase()} \xB7 ${darajaStatus.shortcodeMasked}` : "Daraja Keys Needed"}
          </span>}
      </div>

      {darajaStatus && !darajaStatus.configured && <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-2 leading-relaxed">
          Live STK Push requires Safaricom Daraja credentials in Settings → Secrets. You can still
          enter the client’s M-Pesa confirmation code manually below.
        </p>}

      <div className="flex flex-col sm:flex-row gap-2">
        <div className="flex-1">
          <label className="block text-[11px] font-medium text-neutral-600 mb-1">
            Client M-Pesa Number
          </label>
          <input
    type="tel"
    value={phone}
    onChange={(e) => onPhoneChange(e.target.value)}
    disabled={disabled || isWaitingOrSending}
    placeholder="0712 345 678"
    className="w-full px-3 py-2 text-xs font-mono bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E] disabled:bg-neutral-100"
  />
        </div>
        <div className="sm:self-end">
          <button
    type="button"
    disabled={disabled || isWaitingOrSending || amount <= 0}
    onClick={handleSendStkPrompt}
    className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#0D625B] disabled:opacity-50 whitespace-nowrap"
  >
            {isWaitingOrSending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Smartphone className="w-3.5 h-3.5" />}
            {stkState === "sending" ? "Sending..." : stkState === "waiting" ? "Awaiting PIN..." : `Send Prompt (${formatKES(amount)})`}
          </button>
        </div>
      </div>

      {stkState !== "idle" && <div
    className={`p-2.5 rounded-lg border text-[11px] space-y-2 ${stkState === "paid" ? "bg-emerald-50 border-emerald-300 text-emerald-950" : stkState === "failed" || stkState === "cancelled" ? "bg-red-50 border-red-200 text-red-900" : "bg-white border-neutral-200 text-neutral-700"}`}
  >
          <div className="flex items-start gap-2">
            {stkState === "paid" ? <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" /> : stkState === "failed" || stkState === "cancelled" ? <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" /> : <Loader2 className="w-4 h-4 text-[#0F766E] animate-spin shrink-0 mt-0.5" />}
            <div className="min-w-0 flex-1">
              <p className="font-medium leading-relaxed">{statusMessage}</p>
              {sentToPhone && stkState === "waiting" && <p className="text-[10px] text-neutral-500 font-mono mt-0.5">
                  Prompt sent to {sentToPhone}
                </p>}
              {confirmedReceipt && <p className="text-[10px] font-mono font-bold text-emerald-800 mt-0.5">
                  Verified Receipt: {confirmedReceipt}
                </p>}
            </div>
          </div>

          {checkoutId && stkState === "waiting" && <div className="flex items-center gap-2 pt-1">
              <button
    type="button"
    onClick={handleManualCheck}
    disabled={checkingNow}
    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#111315] bg-neutral-100 border border-neutral-300 rounded-md hover:bg-neutral-200 disabled:opacity-50"
  >
                <RefreshCw className={`w-3 h-3 ${checkingNow ? "animate-spin" : ""}`} />
                {checkingNow ? "Checking..." : "Check Status"}
              </button>
              <button
    type="button"
    onClick={handleResetPrompt}
    className="px-2.5 py-1 text-[11px] font-medium text-neutral-600 hover:text-neutral-900"
  >
                Cancel Wait
              </button>
            </div>}
        </div>}

      <div>
        <label className="block text-[11px] font-medium text-neutral-600 mb-1">
          M-Pesa Transaction Code {stkState === "paid" ? "(Auto-Verified)" : "(Auto-filled on STK or Enter Manually)"}
        </label>
        <input
    type="text"
    value={mpesaRef}
    onChange={(e) => onMpesaRefChange(e.target.value.toUpperCase())}
    disabled={disabled}
    placeholder="e.g. UJK84H29LP"
    className="w-full px-3 py-2 text-xs font-mono uppercase bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
      </div>
    </div>;
};
export {
  MpesaPaymentControl
};
