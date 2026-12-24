import { useCallback, useMemo, useState } from "react";
import {
  Ban,
  CheckCircle2,
  CreditCard,
  Minus,
  Plus,
  Printer,
  Search,
  ShoppingCart,
  Trash2,
  Wrench
} from "lucide-react";
import {
  cancelWrongSale,
  createRepairTicket,
  dispensePosSale,
  formatKES,
  settleUnpaidSale,
  updateRepairJob
} from "../lib/posService";
import { ReceiptModal } from "./ReceiptModal";
import { MpesaPaymentControl } from "./MpesaPaymentControl";
const CASH_NOTE_PRESETS = [500, 1e3, 2e3, 5e3];
const CashTenderFields = ({ amountDue, value, onChange }) => {
  const hasInput = value.trim() !== "";
  const parsed = hasInput ? Math.max(0, Number(value) || 0) : 0;
  const isSufficient = hasInput && parsed >= amountDue;
  const changeDue = Math.max(0, parsed - amountDue);
  const shortfall = Math.max(0, amountDue - parsed);
  return <div className="space-y-2.5">
      <div>
        <label className="block text-[11px] font-medium text-neutral-600 mb-1">
          Amount Received (KES) *
        </label>
        <input
    type="number"
    min={0}
    step="1"
    value={value}
    onChange={(e) => onChange(e.target.value)}
    placeholder={amountDue > 0 ? String(amountDue) : "0"}
    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
    type="button"
    onClick={() => onChange(String(amountDue))}
    className="px-2.5 py-1 text-[11px] font-mono font-medium bg-neutral-100 text-[#111315] border border-neutral-200 rounded-md hover:bg-neutral-200"
  >
          Exact ({formatKES(amountDue)})
        </button>
        {CASH_NOTE_PRESETS.map((note) => <button
    key={note}
    type="button"
    onClick={() => onChange(String(note))}
    className="px-2.5 py-1 text-[11px] font-mono font-medium bg-white text-neutral-700 border border-neutral-200 rounded-md hover:border-[#0F766E] hover:text-[#0F766E]"
  >
            {note.toLocaleString("en-KE")}
          </button>)}
      </div>

      <div
    className={`px-3 py-2.5 rounded-lg border flex items-center justify-between text-xs ${!hasInput ? "bg-neutral-50 border-neutral-200 text-neutral-600" : isSufficient ? "bg-emerald-50 border-emerald-200 text-emerald-900" : "bg-red-50 border-red-200 text-red-900"}`}
  >
        <span className="font-medium">
          {!hasInput ? "Enter cash tendered" : isSufficient ? "Change to Give Back" : "Cash Shortfall"}
        </span>
        <span className="font-mono text-sm font-bold tabular-nums">
          {!hasInput ? formatKES(amountDue) : isSufficient ? formatKES(changeDue) : `-${formatKES(shortfall)}`}
        </span>
      </div>
    </div>;
};
const AttendantDashboard = ({
  profile,
  locations,
  inventory,
  sales,
  repairs,
  technicians
}) => {
  const [activeTab, setActiveTab] = useState("pos");
  const [selectedLocationId, setSelectedLocationId] = useState(
    profile.locationId || "karatina-main"
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [cart, setCart] = useState([]);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [discount, setDiscount] = useState("0");
  const [paymentMethod, setPaymentMethod] = useState("mpesa");
  const [mpesaRef, setMpesaRef] = useState("");
  const [cashReceived, setCashReceived] = useState("");
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [toastMsg, setToastMsg] = useState(null);
  const [receiptSale, setReceiptSale] = useState(null);
  const [receiptRepair, setReceiptRepair] = useState(null);
  const [historyFilter, setHistoryFilter] = useState("all");
  const [historySearch, setHistorySearch] = useState("");
  const [settlingSale, setSettlingSale] = useState(null);
  const [settleMethod, setSettleMethod] = useState("mpesa");
  const [settleRef, setSettleRef] = useState("");
  const [settlePhone, setSettlePhone] = useState("");
  const [settleCashReceived, setSettleCashReceived] = useState("");
  const [cancellingSale, setCancellingSale] = useState(null);
  const [cancelReason, setCancelReason] = useState("");
  const [modalBusy, setModalBusy] = useState(false);
  const [repCustomerName, setRepCustomerName] = useState("");
  const [repCustomerPhone, setRepCustomerPhone] = useState("");
  const [repBrand, setRepBrand] = useState("");
  const [repModel, setRepModel] = useState("");
  const [repImei, setRepImei] = useState("");
  const [repIssue, setRepIssue] = useState("");
  const [repEstCost, setRepEstCost] = useState("");
  const [repTechUid, setRepTechUid] = useState("");
  const [repSubmitting, setRepSubmitting] = useState(false);
  const [settlingRepair, setSettlingRepair] = useState(null);
  const [repPayMethod, setRepPayMethod] = useState("mpesa");
  const [repPayRef, setRepPayRef] = useState("");
  const [repPayPhone, setRepPayPhone] = useState("");
  const [repCashReceived, setRepCashReceived] = useState("");
  const branchInventory = useMemo(
    () => inventory.filter((item) => item.locationId === selectedLocationId),
    [inventory, selectedLocationId]
  );
  const branchLocationsMap = useMemo(() => {
    const map = {};
    locations.forEach((l) => {
      map[l.id] = l;
    });
    return map;
  }, [locations]);
  const showNotice = useCallback((type, text) => {
    setToastMsg({ type, text });
    setTimeout(() => {
      setToastMsg((prev) => prev?.text === text ? null : prev);
    }, 4500);
  }, []);
  const addInventoryToCart = useCallback(
    (inv) => {
      if (inv.quantity <= 0) {
        showNotice("err", `${inv.productName} is out of stock at this branch.`);
        return;
      }
      setCart((prev) => {
        const existing = prev.find((c) => c.inventoryId === inv.id);
        if (existing) {
          if (existing.quantity + 1 > inv.quantity) {
            showNotice("err", `Only ${inv.quantity} units of ${inv.productName} available.`);
            return prev;
          }
          return prev.map(
            (c) => c.inventoryId === inv.id ? {
              ...c,
              quantity: c.quantity + 1,
              lineTotal: (c.quantity + 1) * c.unitPrice
            } : c
          );
        }
        return [
          ...prev,
          {
            productId: inv.productId,
            inventoryId: inv.id,
            sku: inv.sku,
            barcode: inv.barcode,
            productName: inv.productName,
            quantity: 1,
            unitPrice: inv.sellingPrice,
            lineTotal: inv.sellingPrice
          }
        ];
      });
    },
    [showNotice]
  );
  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return branchInventory;
    return branchInventory.filter(
      (i) => i.productName.toLowerCase().includes(q) || i.barcode.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q) || i.category.toLowerCase().includes(q)
    );
  }, [branchInventory, searchQuery]);
  const subtotal = useMemo(() => cart.reduce((sum, i) => sum + i.lineTotal, 0), [cart]);
  const numericDiscount = Math.max(0, Number(discount) || 0);
  const grandTotal = Math.max(0, subtotal - Math.min(subtotal, numericDiscount));
  const numericCashReceived = cashReceived.trim() === "" ? 0 : Math.max(0, Number(cashReceived) || 0);
  const cashChangeDue = Math.max(0, numericCashReceived - grandTotal);
  const updateCartQty = (inventoryId, delta) => {
    const inv = branchInventory.find((i) => i.id === inventoryId);
    const maxQty = inv?.quantity ?? 999;
    setCart(
      (prev) => prev.map((item) => {
        if (item.inventoryId !== inventoryId) return item;
        const next = item.quantity + delta;
        if (next <= 0) return null;
        if (next > maxQty) {
          showNotice("err", `Maximum stock reached (${maxQty} available).`);
          return item;
        }
        return { ...item, quantity: next, lineTotal: next * item.unitPrice };
      }).filter((x) => x !== null)
    );
  };
  const submitPosOrder = async (overrideMpesaRef) => {
    if (cart.length === 0) {
      showNotice("err", "Add at least one product to dispense a sale.");
      return;
    }
    const isCredit = paymentMethod === "credit";
    if (isCredit && !customerName.trim()) {
      showNotice("err", "Customer name is required for unpaid credit sales.");
      return;
    }
    if (paymentMethod === "cash") {
      if (cashReceived.trim() === "" || Number.isNaN(Number(cashReceived)) || numericCashReceived < grandTotal) {
        showNotice(
          "err",
          `Cash received (${formatKES(numericCashReceived)}) must cover the total due (${formatKES(grandTotal)}).`
        );
        return;
      }
    }
    const finalMpesaRef = paymentMethod === "mpesa" ? overrideMpesaRef ?? mpesaRef : "";
    setCheckoutBusy(true);
    try {
      const created = await dispensePosSale({
        locationId: selectedLocationId,
        attendantUid: profile.uid,
        attendantName: profile.displayName,
        customerName: customerName.trim() || "Walk-in Customer",
        customerPhone: customerPhone.trim(),
        items: cart,
        discount: numericDiscount,
        paymentMethod,
        mpesaRef: finalMpesaRef,
        amountReceived: paymentMethod === "cash" ? numericCashReceived : 0,
        changeDue: paymentMethod === "cash" ? cashChangeDue : 0,
        paymentStatus: isCredit ? "unpaid" : "paid"
      });
      setCart([]);
      setCustomerName("");
      setCustomerPhone("");
      setDiscount("0");
      setMpesaRef("");
      setCashReceived("");
      setReceiptSale(created);
      showNotice(
        "ok",
        isCredit ? `Unpaid order ${created.receiptNumber} recorded and tracked.` : paymentMethod === "cash" && cashChangeDue > 0 ? `Sale ${created.receiptNumber} dispensed. Change to give back: ${formatKES(cashChangeDue)}.` : `Sale ${created.receiptNumber} dispensed. Receipt ready.`
      );
    } catch (err) {
      showNotice("err", err instanceof Error ? err.message : "Failed to complete sale.");
    } finally {
      setCheckoutBusy(false);
    }
  };
  const handleCheckout = async (e) => {
    e.preventDefault();
    await submitPosOrder();
  };
  const unpaidSales = useMemo(
    () => sales.filter((s) => s.orderStatus === "completed" && s.paymentStatus === "unpaid"),
    [sales]
  );
  const cancelledSalesCount = useMemo(
    () => sales.filter((s) => s.orderStatus === "cancelled").length,
    [sales]
  );
  const filteredSalesHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return sales.filter((s) => {
      if (historyFilter === "paid" && !(s.orderStatus === "completed" && s.paymentStatus === "paid"))
        return false;
      if (historyFilter === "unpaid" && !(s.orderStatus === "completed" && s.paymentStatus === "unpaid"))
        return false;
      if (historyFilter === "cancelled" && s.orderStatus !== "cancelled") return false;
      if (!q) return true;
      return s.receiptNumber.toLowerCase().includes(q) || s.customerName.toLowerCase().includes(q) || s.customerPhone.toLowerCase().includes(q);
    });
  }, [sales, historyFilter, historySearch]);
  const completeSettleSale = async (overrideMpesaRef) => {
    if (!settlingSale) return;
    const receivedNum = settleCashReceived.trim() === "" ? 0 : Math.max(0, Number(settleCashReceived) || 0);
    if (settleMethod === "cash" && (settleCashReceived.trim() === "" || Number.isNaN(Number(settleCashReceived)) || receivedNum < settlingSale.totalAmount)) {
      showNotice(
        "err",
        `Cash received (${formatKES(receivedNum)}) must be at least ${formatKES(settlingSale.totalAmount)}.`
      );
      return;
    }
    const changeNum = settleMethod === "cash" ? Math.max(0, receivedNum - settlingSale.totalAmount) : 0;
    const finalRef = settleMethod === "mpesa" ? overrideMpesaRef ?? settleRef : "";
    if (settleMethod === "mpesa" && !finalRef.trim()) {
      showNotice("err", "Send an M-Pesa prompt or enter the M-Pesa confirmation code.");
      return;
    }
    setModalBusy(true);
    try {
      await settleUnpaidSale({
        saleId: settlingSale.id,
        paymentMethod: settleMethod,
        mpesaRef: finalRef,
        amountReceived: settleMethod === "cash" ? receivedNum : 0,
        changeDue: changeNum,
        settledByUid: profile.uid,
        settledByName: profile.displayName
      });
      showNotice(
        "ok",
        settleMethod === "cash" && changeNum > 0 ? `Order ${settlingSale.receiptNumber} marked as Paid. Change due: ${formatKES(changeNum)}.` : `Order ${settlingSale.receiptNumber} marked as Paid.`
      );
      setSettlingSale(null);
      setSettleRef("");
      setSettlePhone("");
      setSettleCashReceived("");
    } catch (err) {
      showNotice("err", err instanceof Error ? err.message : "Could not mark sale paid.");
    } finally {
      setModalBusy(false);
    }
  };
  const handleSettleSubmit = async (e) => {
    e.preventDefault();
    await completeSettleSale();
  };
  const handleCancelSubmit = async (e) => {
    e.preventDefault();
    if (!cancellingSale) return;
    setModalBusy(true);
    try {
      await cancelWrongSale({
        sale: cancellingSale,
        cancelReason,
        cancelledByUid: profile.uid,
        cancelledByName: profile.displayName
      });
      showNotice(
        "ok",
        `Order ${cancellingSale.receiptNumber} cancelled and stock restored to branch.`
      );
      setCancellingSale(null);
      setCancelReason("");
    } catch (err) {
      showNotice("err", err instanceof Error ? err.message : "Failed to cancel sale.");
    } finally {
      setModalBusy(false);
    }
  };
  const handleCreateRepair = async (e) => {
    e.preventDefault();
    const cleanName = repCustomerName.trim();
    const cleanPhone = repCustomerPhone.trim();
    const cleanBrand = repBrand.trim();
    const cleanModel = repModel.trim();
    const cleanIssue = repIssue.trim();
    if (!cleanName || !cleanPhone || !cleanBrand || !cleanModel || !cleanIssue) {
      showNotice("err", "Complete customer, device, and issue details.");
      return;
    }
    if (!selectedLocationId || !locations.some((loc) => loc.id === selectedLocationId)) {
      showNotice("err", "Select a valid shop branch before creating a repair ticket.");
      return;
    }
    if (cleanPhone.length < 5 || cleanPhone.length > 30) {
      showNotice("err", "Customer phone number must be between 5 and 30 characters.");
      return;
    }
    if (cleanIssue.length < 3 || cleanIssue.length > 400) {
      showNotice("err", "Issue description must be between 3 and 400 characters.");
      return;
    }
    setRepSubmitting(true);
    try {
      const tech = technicians.find((t) => t.uid === repTechUid);
      const created = await createRepairTicket({
        locationId: selectedLocationId,
        customerName: cleanName,
        customerPhone: repCustomerPhone,
        deviceBrand: repBrand,
        deviceModel: repModel,
        imeiOrSerial: repImei,
        issueDescription: repIssue,
        estimatedCost: Number(repEstCost) || 0,
        assignedTechnicianUid: tech?.uid || "",
        assignedTechnicianName: tech?.displayName || "Unassigned Queue",
        createdByUid: profile.uid
      });
      setRepCustomerName("");
      setRepCustomerPhone("");
      setRepBrand("");
      setRepModel("");
      setRepImei("");
      setRepIssue("");
      setRepEstCost("");
      setRepTechUid("");
      setReceiptRepair(created);
      showNotice("ok", `Repair ticket ${created.ticketNumber} created.`);
    } catch (err) {
      showNotice("err", err instanceof Error ? err.message : "Failed to log repair.");
    } finally {
      setRepSubmitting(false);
    }
  };
  const completeRepairPayment = async (overrideMpesaRef) => {
    if (!settlingRepair) return;
    const receivedNum = repCashReceived.trim() === "" ? 0 : Math.max(0, Number(repCashReceived) || 0);
    if (repPayMethod === "cash" && (repCashReceived.trim() === "" || Number.isNaN(Number(repCashReceived)) || receivedNum < settlingRepair.finalCost)) {
      showNotice(
        "err",
        `Cash received (${formatKES(receivedNum)}) must be at least ${formatKES(settlingRepair.finalCost)}.`
      );
      return;
    }
    const changeNum = repPayMethod === "cash" ? Math.max(0, receivedNum - settlingRepair.finalCost) : 0;
    const finalRef = repPayMethod === "mpesa" ? overrideMpesaRef ?? repPayRef : "";
    if (repPayMethod === "mpesa" && !finalRef.trim()) {
      showNotice("err", "Send an M-Pesa prompt or enter the M-Pesa confirmation code.");
      return;
    }
    setModalBusy(true);
    try {
      await updateRepairJob({
        repairId: settlingRepair.id,
        updates: {
          paymentStatus: "paid",
          paymentMethod: repPayMethod,
          mpesaRef: finalRef,
          amountReceived: repPayMethod === "cash" ? receivedNum : 0,
          changeDue: changeNum,
          status: "completed"
        }
      });
      showNotice(
        "ok",
        repPayMethod === "cash" && changeNum > 0 ? `Repair ${settlingRepair.ticketNumber} settled. Change due: ${formatKES(changeNum)}.` : `Repair ${settlingRepair.ticketNumber} settled & handed over.`
      );
      setSettlingRepair(null);
      setRepPayRef("");
      setRepPayPhone("");
      setRepCashReceived("");
    } catch (err) {
      showNotice("err", err instanceof Error ? err.message : "Failed to settle repair.");
    } finally {
      setModalBusy(false);
    }
  };
  const handleSettleRepair = async (e) => {
    e.preventDefault();
    await completeRepairPayment();
  };
  return <div className="space-y-6">
      {
    /* Toolbar: Segmented Tabs + Branch Switcher */
  }
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4 bg-white border border-neutral-200 rounded-xl p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-neutral-100 rounded-lg max-w-full">
          <button
    type="button"
    onClick={() => setActiveTab("pos")}
    className={`px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-xs font-medium rounded-md transition-colors whitespace-normal sm:whitespace-nowrap text-left sm:text-center ${activeTab === "pos" ? "bg-white text-[#111315] shadow-xs" : "text-neutral-600 hover:text-[#111315]"}`}
  >
            POS Counter
          </button>
          <button
    type="button"
    onClick={() => setActiveTab("unpaid")}
    className={`px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-xs font-medium rounded-md transition-colors whitespace-normal sm:whitespace-nowrap text-left sm:text-center ${activeTab === "unpaid" ? "bg-white text-[#111315] shadow-xs" : "text-neutral-600 hover:text-[#111315]"}`}
  >
            Unpaid Sales ({unpaidSales.length})
          </button>
          <button
    type="button"
    onClick={() => setActiveTab("history")}
    className={`px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-xs font-medium rounded-md transition-colors whitespace-normal sm:whitespace-nowrap text-left sm:text-center ${activeTab === "history" ? "bg-white text-[#111315] shadow-xs" : "text-neutral-600 hover:text-[#111315]"}`}
  >
            Orders &amp; Cancellations ({cancelledSalesCount} cancelled)
          </button>
          <button
    type="button"
    onClick={() => setActiveTab("repairs")}
    className={`px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-xs font-medium rounded-md transition-colors whitespace-normal sm:whitespace-nowrap text-left sm:text-center ${activeTab === "repairs" ? "bg-white text-[#111315] shadow-xs" : "text-neutral-600 hover:text-[#111315]"}`}
  >
            Repair Intake &amp; Pickup ({repairs.filter((r) => r.status === "ready_for_pickup").length} ready)
          </button>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 sm:gap-3 w-full lg:w-auto">
          <label htmlFor="pos-branch" className="text-xs font-medium text-neutral-500 whitespace-nowrap shrink-0">
            Active Branch:
          </label>
          <select
    id="pos-branch"
    value={selectedLocationId}
    onChange={(e) => {
      setSelectedLocationId(e.target.value);
      setCart([]);
      setCashReceived("");
    }}
    className="w-full sm:w-auto min-w-0 flex-1 sm:flex-initial px-3 py-2 text-xs font-medium bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  >
            {locations.map((loc) => <option key={loc.id} value={loc.id}>
                {loc.name}
              </option>)}
          </select>
        </div>
      </div>

      {toastMsg && <div
    className={`px-4 py-3 rounded-xl border text-xs font-medium ${toastMsg.type === "ok" ? "bg-emerald-50 border-emerald-200 text-emerald-900" : "bg-red-50 border-red-200 text-red-900"}`}
  >
          {toastMsg.text}
        </div>}

      {
    /* TAB 1: POS COUNTER */
  }
      {activeTab === "pos" && <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {
    /* Left: Product Search + Inventory Catalog */
  }
          <div className="lg:col-span-7 bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row gap-3">
              <form
    onSubmit={(e) => {
      e.preventDefault();
      if (searchQuery.trim()) {
        const exact = branchInventory.find(
          (i) => i.sku.toLowerCase() === searchQuery.trim().toLowerCase() || i.barcode.toLowerCase() === searchQuery.trim().toLowerCase()
        );
        if (exact) {
          addInventoryToCart(exact);
          setSearchQuery("");
        }
      }
    }}
    className="flex-1 relative"
  >
                <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
    type="text"
    value={searchQuery}
    onChange={(e) => setSearchQuery(e.target.value)}
    placeholder="Search accessory name, category, or SKU..."
    className="w-full pl-10 pr-4 py-2.5 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
              </form>
            </div>

            <div className="flex items-center justify-between text-xs text-neutral-500 border-b border-neutral-100 pb-3">
              <span>Tap any available accessory below to add it to the order</span>
              <span className="font-mono tabular-nums">{filteredProducts.length} SKUs</span>
            </div>

            {filteredProducts.length === 0 ? <div className="py-12 text-center text-sm text-neutral-500">
                No accessories matched your search in this branch.
              </div> : <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[540px] overflow-y-auto pr-1">
                {filteredProducts.map((item) => {
    const out = item.quantity <= 0;
    const low = item.quantity > 0 && item.quantity <= item.reorderLevel;
    return <button
      key={item.id}
      type="button"
      disabled={out}
      onClick={() => addInventoryToCart(item)}
      className={`text-left p-4 rounded-xl border transition-colors flex flex-col justify-between gap-3 ${out ? "bg-neutral-50 border-neutral-200 opacity-55 cursor-not-allowed" : "bg-white border-neutral-200 hover:border-[#0F766E] hover:bg-neutral-50/60"}`}
    >
                      <div className="flex items-start gap-3">
                        {item.photoUrl && <img
      src={item.photoUrl}
      alt={item.productName}
      className="w-11 h-11 rounded-lg object-cover border border-neutral-200 bg-neutral-100 shrink-0"
    />}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2 text-[11px] text-neutral-500 mb-1">
                            <span className="truncate">{item.category}</span>
                            <span className="font-mono shrink-0">{item.sku}</span>
                          </div>
                          <p className="font-display text-sm font-semibold text-[#111315] leading-snug">
                            {item.productName}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-neutral-100">
                        <span className="font-mono text-sm font-bold text-[#111315] tabular-nums">
                          {formatKES(item.sellingPrice)}
                        </span>
                        <span
      className={`font-mono text-xs font-medium tabular-nums ${out ? "text-red-700" : low ? "text-amber-700" : "text-[#0F766E]"}`}
    >
                          {out ? "Out of stock" : `${item.quantity} left`}
                        </span>
                      </div>
                    </button>;
  })}
              </div>}
          </div>

          {
    /* Right: Active Cart & Payment */
  }
          <form
    onSubmit={handleCheckout}
    className="lg:col-span-5 bg-white border border-neutral-200 rounded-xl p-5 space-y-5"
  >
            <div className="flex items-center justify-between border-b border-neutral-100 pb-3.5">
              <div className="flex items-center gap-2">
                <ShoppingCart className="w-4 h-4 text-[#0F766E]" />
                <h2 className="font-display text-base font-semibold text-[#111315]">
                  Current Sale Order
                </h2>
              </div>
              {cart.length > 0 && <button
    type="button"
    onClick={() => {
      setCart([]);
      setCashReceived("");
    }}
    className="text-xs text-red-700 hover:underline"
  >
                  Clear Cart
                </button>}
            </div>

            {cart.length === 0 ? <div className="py-10 text-center text-xs text-neutral-500 border border-dashed border-neutral-200 rounded-lg">
                Tap an item from the catalog to start building a receipt.
              </div> : <div className="space-y-3 max-h-60 overflow-y-auto pr-1">
                {cart.map((item) => <div
    key={item.inventoryId}
    className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-3 py-2 border-b border-neutral-100 last:border-b-0"
  >
                    <div className="min-w-0 flex-1 basis-full sm:basis-auto">
                      <p className="text-xs font-semibold text-[#111315] truncate">
                        {item.productName}
                      </p>
                      <p className="font-mono text-[11px] text-neutral-500 tabular-nums">
                        {formatKES(item.unitPrice)} each
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
    type="button"
    onClick={() => updateCartQty(item.inventoryId, -1)}
    className="w-7 h-7 rounded-md border border-neutral-200 flex items-center justify-center hover:bg-neutral-100"
    aria-label="Decrease quantity"
  >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="w-7 text-center font-mono text-xs font-semibold tabular-nums">
                        {item.quantity}
                      </span>
                      <button
    type="button"
    onClick={() => updateCartQty(item.inventoryId, 1)}
    className="w-7 h-7 rounded-md border border-neutral-200 flex items-center justify-center hover:bg-neutral-100"
    aria-label="Increase quantity"
  >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="text-right w-20 shrink-0">
                      <p className="font-mono text-xs font-semibold text-[#111315] tabular-nums">
                        {formatKES(item.lineTotal)}
                      </p>
                      <button
    type="button"
    onClick={() => setCart((prev) => prev.filter((c) => c.inventoryId !== item.inventoryId))}
    className="text-[11px] text-neutral-400 hover:text-red-600 inline-flex items-center"
    aria-label="Remove item"
  >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>)}
              </div>}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-neutral-100">
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                  Customer Name {paymentMethod === "credit" ? "*" : "(Optional)"}
                </label>
                <input
    type="text"
    value={customerName}
    onChange={(e) => setCustomerName(e.target.value)}
    placeholder="Walk-in Customer"
    className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                  Phone Number
                </label>
                <input
    type="tel"
    value={customerPhone}
    onChange={(e) => setCustomerPhone(e.target.value)}
    placeholder="0712 345 678"
    className="w-full px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                  Payment Mode
                </label>
                <select
    value={paymentMethod}
    onChange={(e) => setPaymentMethod(e.target.value)}
    className="w-full px-3 py-2 text-xs font-medium bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  >
                  <option value="mpesa">M-Pesa (Paid)</option>
                  <option value="cash">Cash (Paid)</option>
                  <option value="card">Card / PDQ (Paid)</option>
                  <option value="credit">Unpaid / Credit Sale</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                  Discount (KES)
                </label>
                <input
    type="number"
    min={0}
    value={discount}
    onChange={(e) => setDiscount(e.target.value)}
    className="w-full px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
              </div>
            </div>

            {paymentMethod === "mpesa" && <MpesaPaymentControl
    amount={grandTotal}
    phone={customerPhone}
    onPhoneChange={setCustomerPhone}
    mpesaRef={mpesaRef}
    onMpesaRefChange={setMpesaRef}
    accountReference="NdeiPOS"
    transactionDesc="Ndei POS Sale"
    contextType="sale"
    disabled={checkoutBusy || cart.length === 0}
    onPaymentConfirmed={(receipt) => {
      if (cart.length > 0 && !checkoutBusy) {
        void submitPosOrder(receipt);
      }
    }}
  />}

            {paymentMethod === "cash" && <CashTenderFields
    amountDue={grandTotal}
    value={cashReceived}
    onChange={setCashReceived}
  />}

            <div className="bg-neutral-50 border border-neutral-200 rounded-lg p-4 space-y-1.5">
              <div className="flex justify-between text-xs text-neutral-600">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">{formatKES(subtotal)}</span>
              </div>
              <div className="flex justify-between text-xs text-neutral-600">
                <span>Discount</span>
                <span className="font-mono tabular-nums">-{formatKES(numericDiscount)}</span>
              </div>
              <div className="flex justify-between text-base font-bold text-[#111315] pt-1.5 border-t border-neutral-200">
                <span>Total Due</span>
                <span className="font-mono tabular-nums">{formatKES(grandTotal)}</span>
              </div>
              {paymentMethod === "cash" && cashReceived.trim() !== "" && <>
                  <div className="flex justify-between text-xs text-neutral-600 pt-1 border-t border-dashed border-neutral-200">
                    <span>Cash Received</span>
                    <span className="font-mono tabular-nums font-medium text-[#111315]">
                      {formatKES(numericCashReceived)}
                    </span>
                  </div>
                  <div className="flex justify-between text-xs font-semibold">
                    <span className="text-neutral-700">Change to Give Back</span>
                    <span
    className={`font-mono tabular-nums ${numericCashReceived >= grandTotal ? "text-[#0F766E]" : "text-red-700"}`}
  >
                      {numericCashReceived >= grandTotal ? formatKES(cashChangeDue) : `Short ${formatKES(grandTotal - numericCashReceived)}`}
                    </span>
                  </div>
                </>}
            </div>

            <button
    type="submit"
    disabled={checkoutBusy || cart.length === 0}
    className="w-full py-3 px-4 rounded-lg bg-[#111315] text-white text-sm font-medium hover:bg-neutral-800 disabled:opacity-50 transition-colors"
  >
              {checkoutBusy ? "Processing Order..." : paymentMethod === "credit" ? "Record Unpaid Sale & Print Slip" : "Dispense Sale & Print Receipt"}
            </button>
          </form>
        </div>}

      {
    /* TAB 2: UNPAID / CREDIT SALES */
  }
      {activeTab === "unpaid" && <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-neutral-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-semibold text-[#111315]">
                Unpaid &amp; Credit Sales Ledger
              </h2>
              <p className="text-xs text-neutral-500 mt-0.5">
                Track pending customer balances and mark orders complete once paid.
              </p>
            </div>
            <div className="font-mono text-sm font-bold text-amber-700 tabular-nums">
              Outstanding: {formatKES(unpaidSales.reduce((sum, s) => sum + s.totalAmount, 0))}
            </div>
          </div>

          {unpaidSales.length === 0 ? <div className="p-12 text-center text-sm text-neutral-500">
              All completed sales are paid in full.
            </div> : <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-neutral-200 text-[11px] font-semibold text-neutral-500 bg-neutral-50">
                    <th className="py-3 px-4">Receipt</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Branch</th>
                    <th className="py-3 px-4">Items</th>
                    <th className="py-3 px-4 text-right">Amount Due</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 text-xs">
                  {unpaidSales.map((sale) => <tr key={sale.id} className="hover:bg-neutral-50">
                      <td className="py-3 px-4 font-mono font-medium text-[#111315]">
                        {sale.receiptNumber}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-[#111315]">{sale.customerName}</p>
                        <p className="font-mono text-[11px] text-neutral-500">
                          {sale.customerPhone || "No phone"}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-neutral-600">
                        {branchLocationsMap[sale.locationId]?.town || sale.locationId}
                      </td>
                      <td className="py-3 px-4 text-neutral-600">
                        {sale.items.map((i) => `${i.quantity}\xD7 ${i.productName}`).join(", ")}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold text-amber-800 tabular-nums">
                        {formatKES(sale.totalAmount)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                        <button
    type="button"
    onClick={() => {
      setSettlingSale(sale);
      setSettleMethod("mpesa");
      setSettleRef("");
      setSettlePhone(sale.customerPhone || "");
      setSettleCashReceived("");
    }}
    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-[#0F766E] rounded-md hover:bg-[#0D625B]"
  >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Mark Paid
                        </button>
                        <button
    type="button"
    onClick={() => setReceiptSale(sale)}
    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-neutral-700 bg-neutral-100 rounded-md hover:bg-neutral-200"
  >
                          <Printer className="w-3.5 h-3.5" />
                          Receipt
                        </button>
                      </td>
                    </tr>)}
                </tbody>
              </table>
            </div>}
        </div>}

      {
    /* TAB 3: SALES HISTORY & CANCELLED ORDERS */
  }
      {activeTab === "history" && <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-neutral-200 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-neutral-100 rounded-lg">
              {["all", "paid", "unpaid", "cancelled"].map((f) => <button
    key={f}
    type="button"
    onClick={() => setHistoryFilter(f)}
    className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors ${historyFilter === f ? "bg-white text-[#111315] shadow-xs" : "text-neutral-600 hover:text-[#111315]"}`}
  >
                  {f}
                </button>)}
            </div>

            <div className="relative w-full md:w-72">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
    type="text"
    value={historySearch}
    onChange={(e) => setHistorySearch(e.target.value)}
    placeholder="Search receipt # or customer..."
    className="w-full pl-9 pr-3 py-2 text-xs border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
            </div>
          </div>

          {filteredSalesHistory.length === 0 ? <div className="p-12 text-center text-sm text-neutral-500">
              No sales records match the current filter.
            </div> : <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-neutral-200 text-[11px] font-semibold text-neutral-500 bg-neutral-50">
                    <th className="py-3 px-4">Receipt</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Order State</th>
                    <th className="py-3 px-4">Payment</th>
                    <th className="py-3 px-4 text-right">Total</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 text-xs">
                  {filteredSalesHistory.map((sale) => {
    const isCancelled = sale.orderStatus === "cancelled";
    return <tr key={sale.id} className="hover:bg-neutral-50">
                        <td className="py-3 px-4 font-mono font-medium text-[#111315]">
                          {sale.receiptNumber}
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-medium text-[#111315]">{sale.customerName}</p>
                          <p className="text-[11px] text-neutral-500">
                            Attendant: {sale.attendantName}
                          </p>
                        </td>
                        <td className="py-3 px-4">
                          {isCancelled ? <div>
                              <span className="font-medium text-red-700">Cancelled</span>
                              <p className="text-[11px] text-neutral-500 max-w-[220px] truncate">
                                Reason: {sale.cancelReason}
                              </p>
                            </div> : <span className="font-medium text-[#0F766E]">Completed</span>}
                        </td>
                        <td className="py-3 px-4">
                          {isCancelled ? <span className="text-neutral-500">Restocked</span> : sale.paymentStatus === "paid" ? <span className="text-[#0F766E] font-medium uppercase">
                              Paid · {sale.paymentMethod}
                            </span> : <span className="text-amber-700 font-medium">Unpaid Credit</span>}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums">
                          {formatKES(sale.totalAmount)}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                          <button
      type="button"
      onClick={() => setReceiptSale(sale)}
      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-neutral-700 bg-neutral-100 rounded-md hover:bg-neutral-200"
    >
                            <Printer className="w-3.5 h-3.5" />
                            Print
                          </button>
                          {!isCancelled && sale.paymentStatus === "unpaid" && <button
      type="button"
      onClick={() => {
        setSettlingSale(sale);
        setSettleMethod("mpesa");
        setSettleRef("");
        setSettlePhone(sale.customerPhone || "");
        setSettleCashReceived("");
      }}
      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-[#0F766E] rounded-md hover:bg-[#0D625B]"
    >
                              <CreditCard className="w-3.5 h-3.5" />
                              Pay
                            </button>}
                          {!isCancelled && <button
      type="button"
      onClick={() => {
        setCancellingSale(sale);
        setCancelReason("");
      }}
      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100"
    >
                              <Ban className="w-3.5 h-3.5" />
                              Cancel Order
                            </button>}
                        </td>
                      </tr>;
  })}
                </tbody>
              </table>
            </div>}
        </div>}

      {
    /* TAB 4: REPAIR INTAKE & PICKUP */
  }
      {activeTab === "repairs" && <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
    onSubmit={handleCreateRepair}
    className="lg:col-span-5 bg-white border border-neutral-200 rounded-xl p-5 space-y-4"
  >
            <div className="flex items-center gap-2 border-b border-neutral-100 pb-3">
              <Wrench className="w-4 h-4 text-[#0F766E]" />
              <h2 className="font-display text-base font-semibold text-[#111315]">
                Log New Phone Repair
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                  Customer Name *
                </label>
                <input
    type="text"
    required
    value={repCustomerName}
    onChange={(e) => setRepCustomerName(e.target.value)}
    className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                  Phone Number *
                </label>
                <input
    type="tel"
    required
    minLength={5}
    maxLength={30}
    value={repCustomerPhone}
    onChange={(e) => setRepCustomerPhone(e.target.value)}
    placeholder="0712 345 678"
    className="w-full px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                  Device Brand *
                </label>
                <input
    type="text"
    required
    value={repBrand}
    onChange={(e) => setRepBrand(e.target.value)}
    placeholder="Apple, Samsung, Tecno..."
    className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                  Device Model *
                </label>
                <input
    type="text"
    required
    value={repModel}
    onChange={(e) => setRepModel(e.target.value)}
    placeholder="iPhone 13 / Galaxy A54"
    className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                  IMEI / Serial
                </label>
                <input
    type="text"
    value={repImei}
    onChange={(e) => setRepImei(e.target.value)}
    className="w-full px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                  Estimated Cost (KES)
                </label>
                <input
    type="number"
    min={0}
    value={repEstCost}
    onChange={(e) => setRepEstCost(e.target.value)}
    className="w-full px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                Assign Technician
              </label>
              <select
    value={repTechUid}
    onChange={(e) => setRepTechUid(e.target.value)}
    className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  >
                <option value="">Leave in Unassigned Queue</option>
                {technicians.map((t) => <option key={t.uid} value={t.uid}>
                    {t.displayName} {t.specialty ? `(${t.specialty})` : ""}
                  </option>)}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                Issue Description *
              </label>
              <textarea
    rows={3}
    required
    minLength={3}
    maxLength={400}
    value={repIssue}
    onChange={(e) => setRepIssue(e.target.value)}
    placeholder="Describe fault, screen damage, or diagnostic request..."
    className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
            </div>

            <button
    type="submit"
    disabled={repSubmitting}
    className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#111315] rounded-lg hover:bg-neutral-800 disabled:opacity-50"
  >
              {repSubmitting ? "Creating Ticket..." : "Create Repair Ticket & Print Stub"}
            </button>
          </form>

          <div className="lg:col-span-7 bg-white border border-neutral-200 rounded-xl overflow-hidden">
            <div className="p-5 border-b border-neutral-200">
              <h2 className="font-display text-base font-semibold text-[#111315]">
                Customer Repair Collection &amp; Status
              </h2>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-neutral-200 text-[11px] font-semibold text-neutral-500 bg-neutral-50">
                    <th className="py-3 px-4">Ticket</th>
                    <th className="py-3 px-4">Device &amp; Client</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Charge</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 text-xs">
                  {repairs.map((rep) => <tr key={rep.id} className="hover:bg-neutral-50">
                      <td className="py-3 px-4 font-mono font-medium">{rep.ticketNumber}</td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-[#111315]">
                          {rep.deviceBrand} {rep.deviceModel}
                        </p>
                        <p className="text-[11px] text-neutral-500">
                          {rep.customerName} · {rep.assignedTechnicianName}
                        </p>
                      </td>
                      <td className="py-3 px-4">
                        <span className="capitalize font-medium text-neutral-800">
                          {rep.status.replace(/_/g, " ")}
                        </span>
                        <p
    className={`text-[11px] ${rep.paymentStatus === "paid" ? "text-[#0F766E]" : "text-amber-700"}`}
  >
                          {rep.paymentStatus === "paid" ? "Paid" : "Unpaid"}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums">
                        {formatKES(rep.finalCost)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                        <button
    type="button"
    onClick={() => setReceiptRepair(rep)}
    className="px-2.5 py-1.5 text-xs font-medium text-neutral-700 bg-neutral-100 rounded-md hover:bg-neutral-200"
  >
                          Ticket
                        </button>
                        {rep.paymentStatus === "unpaid" && rep.status !== "cancelled" && <button
    type="button"
    onClick={() => {
      setSettlingRepair(rep);
      setRepPayMethod("mpesa");
      setRepPayRef("");
      setRepPayPhone(rep.customerPhone || "");
      setRepCashReceived("");
    }}
    className="px-2.5 py-1.5 text-xs font-medium text-white bg-[#0F766E] rounded-md hover:bg-[#0D625B]"
  >
                            Collect Pay
                          </button>}
                      </td>
                    </tr>)}
                </tbody>
              </table>
            </div>
          </div>
        </div>}

      {
    /* Settle Unpaid Sale Modal */
  }
      {settlingSale && <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
    onSubmit={handleSettleSubmit}
    className="bg-white border border-neutral-200 rounded-xl max-w-md w-full p-6 space-y-4"
  >
            <h3 className="font-display text-base font-semibold text-[#111315]">
              Mark Unpaid Sale Complete ({settlingSale.receiptNumber})
            </h3>
            <p className="text-xs text-neutral-600">
              Customer: <span className="font-semibold">{settlingSale.customerName}</span> · Amount:{" "}
              <span className="font-mono font-bold text-[#111315]">
                {formatKES(settlingSale.totalAmount)}
              </span>
            </p>
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">
                Payment Method
              </label>
              <select
    value={settleMethod}
    onChange={(e) => setSettleMethod(e.target.value)}
    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
  >
                <option value="mpesa">M-Pesa</option>
                <option value="cash">Cash</option>
                <option value="card">Card</option>
              </select>
            </div>
            {settleMethod === "mpesa" && <MpesaPaymentControl
    amount={settlingSale.totalAmount}
    phone={settlePhone}
    onPhoneChange={setSettlePhone}
    mpesaRef={settleRef}
    onMpesaRefChange={setSettleRef}
    accountReference={settlingSale.receiptNumber}
    transactionDesc="Credit Settle"
    contextType="credit_settle"
    referenceId={settlingSale.id}
    disabled={modalBusy}
    onPaymentConfirmed={(receipt) => {
      if (!modalBusy) {
        void completeSettleSale(receipt);
      }
    }}
  />}
            {settleMethod === "cash" && <CashTenderFields
    amountDue={settlingSale.totalAmount}
    value={settleCashReceived}
    onChange={setSettleCashReceived}
  />}
            <div className="flex justify-end gap-2 pt-2">
              <button
    type="button"
    onClick={() => {
      setSettlingSale(null);
      setSettleCashReceived("");
    }}
    className="px-4 py-2 text-xs font-medium text-neutral-700 bg-neutral-100 rounded-lg"
  >
                Cancel
              </button>
              <button
    type="submit"
    disabled={modalBusy}
    className="px-4 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-lg"
  >
                {modalBusy ? "Saving..." : "Confirm Payment"}
              </button>
            </div>
          </form>
        </div>}

      {
    /* Cancel Wrong Sale Modal */
  }
      {cancellingSale && <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
    onSubmit={handleCancelSubmit}
    className="bg-white border border-neutral-200 rounded-xl max-w-md w-full p-6 space-y-4"
  >
            <h3 className="font-display text-base font-semibold text-red-800">
              Cancel Wrong Sale ({cancellingSale.receiptNumber})
            </h3>
            <p className="text-xs text-neutral-600 leading-relaxed">
              Cancelling this order restores all sold items back into branch inventory and preserves
              this cancelled record permanently in the audit log.
            </p>
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">
                Reason for Cancellation *
              </label>
              <textarea
    rows={3}
    required
    minLength={3}
    value={cancelReason}
    onChange={(e) => setCancelReason(e.target.value)}
    placeholder="e.g. Wrong item added at counter / customer changed mind"
    className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg"
  />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
    type="button"
    onClick={() => setCancellingSale(null)}
    className="px-4 py-2 text-xs font-medium text-neutral-700 bg-neutral-100 rounded-lg"
  >
                Keep Order
              </button>
              <button
    type="submit"
    disabled={modalBusy}
    className="px-4 py-2 text-xs font-medium text-white bg-red-700 rounded-lg hover:bg-red-800"
  >
                {modalBusy ? "Cancelling..." : "Cancel Order & Restock"}
              </button>
            </div>
          </form>
        </div>}

      {
    /* Collect Repair Payment Modal */
  }
      {settlingRepair && <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
    onSubmit={handleSettleRepair}
    className="bg-white border border-neutral-200 rounded-xl max-w-md w-full p-6 space-y-4"
  >
            <h3 className="font-display text-base font-semibold text-[#111315]">
              Collect Repair Payment ({settlingRepair.ticketNumber})
            </h3>
            <p className="text-xs text-neutral-600">
              {settlingRepair.deviceBrand} {settlingRepair.deviceModel} · Charge:{" "}
              <span className="font-mono font-bold text-[#111315]">
                {formatKES(settlingRepair.finalCost)}
              </span>
            </p>
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">
                Payment Method
              </label>
              <select
    value={repPayMethod}
    onChange={(e) => setRepPayMethod(e.target.value)}
    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
  >
                <option value="mpesa">M-Pesa</option>
                <option value="cash">Cash</option>
                <option value="card">Card</option>
              </select>
            </div>
            {repPayMethod === "mpesa" && <MpesaPaymentControl
    amount={settlingRepair.finalCost}
    phone={repPayPhone}
    onPhoneChange={setRepPayPhone}
    mpesaRef={repPayRef}
    onMpesaRefChange={setRepPayRef}
    accountReference={settlingRepair.ticketNumber}
    transactionDesc="Repair Pay"
    contextType="repair_settle"
    referenceId={settlingRepair.id}
    disabled={modalBusy}
    onPaymentConfirmed={(receipt) => {
      if (!modalBusy) {
        void completeRepairPayment(receipt);
      }
    }}
  />}
            {repPayMethod === "cash" && <CashTenderFields
    amountDue={settlingRepair.finalCost}
    value={repCashReceived}
    onChange={setRepCashReceived}
  />}
            <div className="flex justify-end gap-2 pt-2">
              <button
    type="button"
    onClick={() => {
      setSettlingRepair(null);
      setRepCashReceived("");
    }}
    className="px-4 py-2 text-xs font-medium text-neutral-700 bg-neutral-100 rounded-lg"
  >
                Cancel
              </button>
              <button
    type="submit"
    disabled={modalBusy}
    className="px-4 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-lg"
  >
                {modalBusy ? "Saving..." : "Complete Payment"}
              </button>
            </div>
          </form>
        </div>}

      <ReceiptModal
    sale={receiptSale}
    repair={receiptRepair}
    location={receiptSale ? branchLocationsMap[receiptSale.locationId] : receiptRepair ? branchLocationsMap[receiptRepair.locationId] : void 0}
    onClose={() => {
      setReceiptSale(null);
      setReceiptRepair(null);
    }}
  />
    </div>;
};
export {
  AttendantDashboard
};
