import React, { useMemo, useState } from "react";
import {
  ArrowLeftRight,
  Building2,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  PackagePlus,
  Plus,
  Printer,
  RefreshCw,
  Smartphone,
  Trash2,
  UserPlus,
  Wrench
} from "lucide-react";
import {
  addStockToLocation,
  cancelWrongSale,
  createProductAndStock,
  createStaffCredentials,
  createStoreLocation,
  fetchMpesaIntegrationStatus,
  fetchPortalPinConfig,
  formatKES,
  removeStaffMember,
  settleUnpaidSale,
  toggleStaffMemberActive,
  transferStockBetweenLocations,
  updateOrUpgradeStaffPassword,
  updatePortalPinConfig,
  updateRepairJob,
  uploadProductPhoto,
  upsertStaffDirectoryMember
} from "../lib/posService";
import { OwnerAnalyticsView } from "./OwnerAnalyticsView";
import { ProductPhotoField } from "./ProductPhotoField";
import { ReceiptModal } from "./ReceiptModal";
import { MpesaPaymentControl } from "./MpesaPaymentControl";
const CATEGORIES = [
  "Chargers & Cables",
  "Power Banks",
  "Audio & Earbuds",
  "Cases & Protection",
  "Spare Parts",
  "Smart Gadgets"
];
const OwnerDashboard = ({
  profile,
  locations,
  products,
  inventory,
  movements,
  sales,
  repairs,
  staffDirectory,
  technicians,
  onOpenStaffLoginScreen
}) => {
  const [activeTab, setActiveTab] = useState("analytics");
  const [branchFilter, setBranchFilter] = useState("all");
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showNewProduct, setShowNewProduct] = useState(false);
  const [prodName, setProdName] = useState("");
  const [prodSku, setProdSku] = useState("");
  const [prodBarcode, setProdBarcode] = useState("");
  const [prodCategory, setProdCategory] = useState("Chargers & Cables");
  const [prodBrand, setProdBrand] = useState("");
  const [prodCost, setProdCost] = useState("");
  const [prodPrice, setProdPrice] = useState("");
  const [prodReorder, setProdReorder] = useState("5");
  const [prodBranch, setProdBranch] = useState("karatina-main");
  const [prodInitQty, setProdInitQty] = useState("10");
  const [prodPhotoBlob, setProdPhotoBlob] = useState(null);
  const [prodPhotoPreview, setProdPhotoPreview] = useState(null);
  const [restockTarget, setRestockTarget] = useState(null);
  const [restockQty, setRestockQty] = useState("10");
  const [restockRef, setRestockRef] = useState("");
  const [restockNote, setRestockNote] = useState("");
  const [showTransfer, setShowTransfer] = useState(false);
  const [xferProductId, setXferProductId] = useState("");
  const [xferFrom, setXferFrom] = useState("karatina-main");
  const [xferTo, setXferTo] = useState("nyeri-branch");
  const [xferQty, setXferQty] = useState("2");
  const [orderStatusFilter, setOrderStatusFilter] = useState("all");
  const [receiptSale, setReceiptSale] = useState(null);
  const [receiptRepair, setReceiptRepair] = useState(null);
  const [cancellingOrder, setCancellingOrder] = useState(null);
  const [cancelReason, setCancelReason] = useState("");
  const [settlingOrder, setSettlingOrder] = useState(null);
  const [settleMethod, setSettleMethod] = useState("mpesa");
  const [settlePhone, setSettlePhone] = useState("");
  const [settleMpesaRef, setSettleMpesaRef] = useState("");
  const [mpesaStatus, setMpesaStatus] = useState(null);
  const [mpesaLoading, setMpesaLoading] = useState(false);
  const [staffCreateMode, setStaffCreateMode] = useState("credentials");
  const [staffUsername, setStaffUsername] = useState("");
  const [staffPassword, setStaffPassword] = useState("");
  const [showStaffPassword, setShowStaffPassword] = useState(false);
  const [staffEmail, setStaffEmail] = useState("");
  const [staffName, setStaffName] = useState("");
  const [staffRole, setStaffRole] = useState("attendant");
  const [staffBranch, setStaffBranch] = useState("karatina-main");
  const [staffSpecialty, setStaffSpecialty] = useState("");
  const [staffFormError, setStaffFormError] = useState(null);
  const [createdCredentialBanner, setCreatedCredentialBanner] = useState(null);
  const [copiedCreds, setCopiedCreds] = useState(false);
  const [editingPasswordFor, setEditingPasswordFor] = useState(null);
  const [resetPasswordInput, setResetPasswordInput] = useState("");
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [locName, setLocName] = useState("");
  const [locTown, setLocTown] = useState("");
  const [locAddress, setLocAddress] = useState("");
  const [locPhone, setLocPhone] = useState("");
  const [locHours, setLocHours] = useState("Mon\u2013Sat 8:00 AM \u2013 7:30 PM");
  const [portalPinConfig, setPortalPinConfig] = useState({ enabled: false, updatedAt: 0 });
  const [portalPinLoading, setPortalPinLoading] = useState(false);
  const [portalPinInput, setPortalPinInput] = useState("");
  const [portalPinConfirm, setPortalPinConfirm] = useState("");
  const [showPortalPinInput, setShowPortalPinInput] = useState(false);
  const [portalPinBusy, setPortalPinBusy] = useState(false);
  const [portalPinError, setPortalPinError] = useState(null);
  const locationsMap = useMemo(() => {
    const m = {};
    locations.forEach((l) => {
      m[l.id] = l;
    });
    return m;
  }, [locations]);
  const productsMap = useMemo(() => {
    const m = {};
    products.forEach((p) => {
      m[p.id] = p;
    });
    return m;
  }, [products]);
  const scopedSales = useMemo(
    () => branchFilter === "all" ? sales : sales.filter((s) => s.locationId === branchFilter),
    [sales, branchFilter]
  );
  const scopedRepairs = useMemo(
    () => branchFilter === "all" ? repairs : repairs.filter((r) => r.locationId === branchFilter),
    [repairs, branchFilter]
  );
  const scopedInventory = useMemo(
    () => branchFilter === "all" ? inventory : inventory.filter((i) => i.locationId === branchFilter),
    [inventory, branchFilter]
  );
  const metrics = useMemo(() => {
    const completedPaidSales = scopedSales.filter(
      (s) => s.orderStatus === "completed" && s.paymentStatus === "paid"
    );
    const unpaidSales = scopedSales.filter(
      (s) => s.orderStatus === "completed" && s.paymentStatus === "unpaid"
    );
    const cancelledSales = scopedSales.filter((s) => s.orderStatus === "cancelled");
    const salesRevenue = completedPaidSales.reduce((sum, s) => sum + s.totalAmount, 0);
    const repairRevenue = scopedRepairs.filter((r) => r.paymentStatus === "paid" && r.status !== "cancelled").reduce((sum, r) => sum + r.finalCost, 0);
    let estCostOfGoods = 0;
    for (const s of completedPaidSales) {
      for (const item of s.items) {
        const prod = productsMap[item.productId];
        estCostOfGoods += (prod?.costPrice ?? 0) * item.quantity;
      }
    }
    const unpaidTotal = unpaidSales.reduce((sum, s) => sum + s.totalAmount, 0) + scopedRepairs.filter((r) => r.paymentStatus === "unpaid" && r.status !== "cancelled").reduce((sum, r) => sum + r.finalCost, 0);
    const lowStockCount = scopedInventory.filter((i) => i.quantity <= i.reorderLevel).length;
    const activeRepairsCount = scopedRepairs.filter(
      (r) => !["completed", "cancelled"].includes(r.status)
    ).length;
    const totalRevenue = salesRevenue + repairRevenue;
    const estGrossProfit = salesRevenue - estCostOfGoods + repairRevenue;
    const marginPct = totalRevenue > 0 ? Math.round(estGrossProfit / totalRevenue * 1e3) / 10 : 0;
    return {
      totalRevenue,
      salesRevenue,
      repairRevenue,
      estGrossProfit,
      marginPct,
      unpaidTotal,
      unpaidCount: unpaidSales.length,
      cancelledCount: cancelledSales.length,
      cancelledTotal: cancelledSales.reduce((sum, s) => sum + s.totalAmount, 0),
      lowStockCount,
      activeRepairsCount
    };
  }, [scopedSales, scopedRepairs, scopedInventory, productsMap]);
  const showToast = (type, text) => {
    setNotice({ type, text });
    setTimeout(() => {
      setNotice((prev) => prev?.text === text ? null : prev);
    }, 4500);
  };
  const loadMpesaStatus = async () => {
    setMpesaLoading(true);
    try {
      const data = await fetchMpesaIntegrationStatus();
      setMpesaStatus(data);
    } catch {
    } finally {
      setMpesaLoading(false);
    }
  };
  const loadPortalPinConfig = async () => {
    setPortalPinLoading(true);
    try {
      const cfg = await fetchPortalPinConfig();
      setPortalPinConfig(cfg);
    } catch {
    } finally {
      setPortalPinLoading(false);
    }
  };
  const handleSavePortalPin = async (e) => {
    e.preventDefault();
    setPortalPinError(null);
    const cleaned = portalPinInput.trim();
    if (!/^\d{4}$/.test(cleaned)) {
      setPortalPinError("PIN must be exactly 4 numeric digits.");
      return;
    }
    if (cleaned !== portalPinConfirm.trim()) {
      setPortalPinError("PIN confirmation does not match.");
      return;
    }
    setPortalPinBusy(true);
    try {
      const res = await updatePortalPinConfig({ pin: cleaned });
      setPortalPinConfig(res);
      setPortalPinInput("");
      setPortalPinConfirm("");
      setShowPortalPinInput(false);
      showToast("ok", "Staff Portal unlock PIN saved.");
    } catch (err) {
      setPortalPinError(err instanceof Error ? err.message : "Failed to save Staff Portal PIN.");
    } finally {
      setPortalPinBusy(false);
    }
  };
  const handleRemovePortalPin = async () => {
    setPortalPinError(null);
    setPortalPinBusy(true);
    try {
      const res = await updatePortalPinConfig({ clear: true });
      setPortalPinConfig(res);
      setPortalPinInput("");
      setPortalPinConfirm("");
      showToast("ok", "Staff Portal unlock PIN removed.");
    } catch (err) {
      setPortalPinError(err instanceof Error ? err.message : "Failed to remove Staff Portal PIN.");
    } finally {
      setPortalPinBusy(false);
    }
  };
  React.useEffect(() => {
    void loadMpesaStatus();
    void loadPortalPinConfig();
  }, []);
  const updateProdPhoto = (blob, nextPreview) => {
    if (prodPhotoPreview && prodPhotoPreview.startsWith("blob:")) {
      URL.revokeObjectURL(prodPhotoPreview);
    }
    setProdPhotoBlob(blob);
    setProdPhotoPreview(nextPreview);
  };
  const resetNewProductModal = () => {
    updateProdPhoto(null, null);
    setShowNewProduct(false);
  };
  const handleAddProduct = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      let photoUrl;
      if (prodPhotoBlob) {
        photoUrl = await uploadProductPhoto(prodPhotoBlob);
      }
      await createProductAndStock({
        sku: prodSku,
        barcode: prodBarcode,
        name: prodName,
        category: prodCategory,
        brand: prodBrand,
        costPrice: Number(prodCost) || 0,
        sellingPrice: Number(prodPrice) || 0,
        reorderLevel: Number(prodReorder) || 5,
        unit: "pcs",
        locationId: prodBranch,
        initialQuantity: Number(prodInitQty) || 0,
        photoUrl,
        ownerUid: profile.uid,
        ownerName: profile.displayName,
        locations
      });
      showToast("ok", `Added ${prodName} across multi-location inventory.`);
      resetNewProductModal();
      setProdName("");
      setProdSku("");
      setProdBarcode("");
      setProdBrand("");
      setProdCost("");
      setProdPrice("");
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : "Could not add product.");
    } finally {
      setBusy(false);
    }
  };
  const handleRestock = async (e) => {
    e.preventDefault();
    if (!restockTarget) return;
    setBusy(true);
    try {
      await addStockToLocation({
        inventory: restockTarget,
        quantityAdded: Number(restockQty) || 0,
        referenceId: restockRef,
        note: restockNote,
        ownerUid: profile.uid,
        ownerName: profile.displayName
      });
      showToast("ok", `Restocked ${restockTarget.productName} (+${restockQty}).`);
      setRestockTarget(null);
      setRestockRef("");
      setRestockNote("");
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : "Restock failed.");
    } finally {
      setBusy(false);
    }
  };
  const handleTransfer = async (e) => {
    e.preventDefault();
    const product = productsMap[xferProductId];
    if (!product) {
      showToast("err", "Select a product to transfer.");
      return;
    }
    setBusy(true);
    try {
      await transferStockBetweenLocations({
        product,
        fromLocationId: xferFrom,
        toLocationId: xferTo,
        quantity: Number(xferQty) || 0,
        ownerUid: profile.uid,
        ownerName: profile.displayName
      });
      showToast("ok", `Transferred ${xferQty}\xD7 ${product.name}.`);
      setShowTransfer(false);
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : "Transfer failed.");
    } finally {
      setBusy(false);
    }
  };
  const handleAssignTechnician = async (repairId, techUid) => {
    const tech = technicians.find((t) => t.uid === techUid);
    setBusy(true);
    try {
      await updateRepairJob({
        repairId,
        updates: {
          assignedTechnicianUid: tech?.uid || "",
          assignedTechnicianName: tech?.displayName || "Unassigned Queue"
        }
      });
      showToast("ok", tech ? `Assigned to ${tech.displayName}.` : "Moved to Unassigned Queue.");
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : "Failed to assign technician.");
    } finally {
      setBusy(false);
    }
  };
  const buildRandomPassword = () => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789@#";
    const randomValues = new Uint32Array(10);
    window.crypto.getRandomValues(randomValues);
    let generated = "";
    for (let i = 0; i < randomValues.length; i++) {
      generated += chars[randomValues[i] % chars.length];
    }
    return generated;
  };
  const generateStaffPassword = () => {
    setStaffPassword(buildRandomPassword());
    setShowStaffPassword(true);
  };
  const generateResetPassword = () => {
    setResetPasswordInput(buildRandomPassword());
    setShowResetPassword(true);
  };
  const handleAddStaff = async (e) => {
    e.preventDefault();
    setStaffFormError(null);
    const effectiveBranch = staffBranch || locations[0]?.id || "karatina-main";
    setBusy(true);
    try {
      if (staffCreateMode === "credentials") {
        const result = await createStaffCredentials({
          username: staffUsername,
          password: staffPassword,
          fullName: staffName,
          role: staffRole,
          locationId: effectiveBranch,
          specialty: staffSpecialty
        });
        setCreatedCredentialBanner({
          fullName: staffName.trim(),
          username: result.username,
          password: staffPassword,
          role: staffRole,
          branchName: locationsMap[effectiveBranch]?.name || effectiveBranch,
          mode: result.mode
        });
        setCopiedCreds(false);
        showToast("ok", `Created login "${result.username}" for ${staffName.trim()} (${staffRole}).`);
        setStaffUsername("");
        setStaffPassword("");
        setStaffName("");
        setStaffSpecialty("");
      } else {
        await upsertStaffDirectoryMember({
          email: staffEmail,
          fullName: staffName,
          role: staffRole,
          locationId: effectiveBranch,
          specialty: staffSpecialty,
          active: true
        });
        showToast("ok", `Authorized ${staffEmail} as ${staffRole}.`);
        setStaffEmail("");
        setStaffName("");
        setStaffSpecialty("");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to save staff member.";
      setStaffFormError(msg);
      showToast("err", msg);
    } finally {
      setBusy(false);
    }
  };
  const handleToggleStaffActive = async (member) => {
    setBusy(true);
    try {
      const nextActive = await toggleStaffMemberActive(member);
      showToast(
        "ok",
        `${member.fullName} is now ${nextActive ? "active" : "suspended"}.`
      );
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : "Could not update staff status.");
    } finally {
      setBusy(false);
    }
  };
  const handleRemoveStaff = async (member) => {
    setBusy(true);
    try {
      await removeStaffMember(member);
      showToast("ok", `Removed ${member.fullName} from staff directory.`);
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : "Could not remove staff member.");
    } finally {
      setBusy(false);
    }
  };
  const handleResetStaffPassword = async (e) => {
    e.preventDefault();
    if (!editingPasswordFor) return;
    setBusy(true);
    try {
      const target = editingPasswordFor;
      const newPassword = resetPasswordInput;
      const mode = await updateOrUpgradeStaffPassword({
        member: target,
        newPassword
      });
      setCreatedCredentialBanner({
        fullName: target.fullName,
        username: target.username || target.email,
        password: newPassword,
        role: target.role,
        branchName: locationsMap[target.locationId]?.name || target.locationId,
        mode,
        isReset: true
      });
      setCopiedCreds(false);
      showToast(
        "ok",
        mode === "password" ? `Upgraded ${target.fullName} to Direct Standalone Login.` : `Updated password for ${target.fullName}. Copy the new password from the banner above.`
      );
      setEditingPasswordFor(null);
      setResetPasswordInput("");
      setShowResetPassword(false);
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : "Failed to update password.");
    } finally {
      setBusy(false);
    }
  };
  const handleAddLocation = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await createStoreLocation({
        name: locName,
        town: locTown,
        address: locAddress,
        phone: locPhone,
        hours: locHours
      });
      showToast("ok", `Added new branch location: ${locName}`);
      setLocName("");
      setLocTown("");
      setLocAddress("");
      setLocPhone("");
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : "Failed to add branch.");
    } finally {
      setBusy(false);
    }
  };
  const filteredOrders = useMemo(() => {
    return scopedSales.filter((s) => {
      if (orderStatusFilter === "paid")
        return s.orderStatus === "completed" && s.paymentStatus === "paid";
      if (orderStatusFilter === "unpaid")
        return s.orderStatus === "completed" && s.paymentStatus === "unpaid";
      if (orderStatusFilter === "cancelled") return s.orderStatus === "cancelled";
      return true;
    });
  }, [scopedSales, orderStatusFilter]);
  return <div className="space-y-6">
      {
    /* Top Toolbar */
  }
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4 bg-white border border-neutral-200 rounded-xl p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-neutral-100 rounded-lg max-w-full">
          {[
    { id: "analytics", label: "Analytics & Oversight" },
    { id: "inventory", label: "Multi-Location Stock" },
    { id: "orders", label: "Sales & Cancellations" },
    { id: "repairs", label: "Repairs & Techs" },
    { id: "staff", label: "Staff & Branches" }
  ].map((tab) => <button
    key={tab.id}
    type="button"
    onClick={() => setActiveTab(tab.id)}
    className={`px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-xs font-medium rounded-md transition-colors whitespace-normal sm:whitespace-nowrap text-left sm:text-center ${activeTab === tab.id ? "bg-white text-[#111315] shadow-xs" : "text-neutral-600 hover:text-[#111315]"}`}
  >
              {tab.label}
            </button>)}
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 sm:gap-3 w-full lg:w-auto">
          <label htmlFor="owner-branch-filter" className="text-xs font-medium text-neutral-500 shrink-0">
            Scope:
          </label>
          <select
    id="owner-branch-filter"
    value={branchFilter}
    onChange={(e) => setBranchFilter(e.target.value)}
    className="w-full sm:w-auto min-w-0 flex-1 sm:flex-initial px-3 py-2 text-xs font-medium bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  >
            <option value="all">All Store Locations</option>
            {locations.map((l) => <option key={l.id} value={l.id}>
                {l.name}
              </option>)}
          </select>
        </div>
      </div>

      {notice && <div
    className={`px-4 py-3 rounded-xl border text-xs font-medium ${notice.type === "ok" ? "bg-emerald-50 border-emerald-200 text-emerald-900" : "bg-red-50 border-red-200 text-red-900"}`}
  >
          {notice.text}
        </div>}

      {
    /* KPI Strip */
  }
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
        <div className="bg-white border border-neutral-200 rounded-xl p-3.5 sm:p-5 min-w-0">
          <p className="text-xs text-neutral-500 mb-1">Paid Revenue</p>
          <p className="font-mono text-base sm:text-xl font-bold text-[#111315] tabular-nums break-words">
            {formatKES(metrics.totalRevenue)}
          </p>
          <p className="text-[11px] text-[#0F766E] mt-1 font-mono tabular-nums break-words">
            Est. Profit {formatKES(metrics.estGrossProfit)} ({metrics.marginPct}%)
          </p>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-3.5 sm:p-5 min-w-0">
          <p className="text-xs text-neutral-500 mb-1">Unpaid Credit</p>
          <p className="font-mono text-base sm:text-xl font-bold text-amber-700 tabular-nums break-words">
            {formatKES(metrics.unpaidTotal)}
          </p>
          <p className="text-[11px] text-neutral-500 mt-1">{metrics.unpaidCount} pending invoices</p>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-3.5 sm:p-5 min-w-0">
          <p className="text-xs text-neutral-500 mb-1">Cancelled Orders</p>
          <p className="font-mono text-base sm:text-xl font-bold text-red-700 tabular-nums">
            {metrics.cancelledCount}
          </p>
          <p className="text-[11px] text-neutral-500 mt-1 font-mono tabular-nums break-words">
            {formatKES(metrics.cancelledTotal)} reversed
          </p>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-3.5 sm:p-5 min-w-0">
          <p className="text-xs text-neutral-500 mb-1">Active Repairs</p>
          <p className="font-mono text-base sm:text-xl font-bold text-[#111315] tabular-nums">
            {metrics.activeRepairsCount}
          </p>
          <p className="text-[11px] text-neutral-500 mt-1">
            {technicians.length} active technicians
          </p>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-3.5 sm:p-5 col-span-2 lg:col-span-1 min-w-0">
          <p className="text-xs text-neutral-500 mb-1">Low-Stock Alerts</p>
          <p
    className={`font-mono text-base sm:text-xl font-bold tabular-nums ${metrics.lowStockCount > 0 ? "text-amber-700" : "text-[#0F766E]"}`}
  >
            {metrics.lowStockCount}
          </p>
          <p className="text-[11px] text-neutral-500 mt-1">SKUs at/below reorder level</p>
        </div>
      </div>

      {
    /* TAB 1: ADVANCED ANALYTICS & OVERSIGHT */
  }
      {activeTab === "analytics" && <OwnerAnalyticsView
    locations={locations}
    products={products}
    inventory={scopedInventory}
    allInventory={inventory}
    movements={movements}
    sales={scopedSales}
    allSales={sales}
    repairs={scopedRepairs}
    allRepairs={repairs}
    staffDirectory={staffDirectory}
    branchFilter={branchFilter}
    onChangeBranchFilter={setBranchFilter}
    onOpenRestock={(item) => {
      setRestockTarget(item);
      setRestockQty("10");
    }}
    onOpenOrdersTab={(filter) => {
      setOrderStatusFilter(filter);
      setActiveTab("orders");
    }}
    onOpenRepairsTab={() => setActiveTab("repairs")}
  />}

      {
    /* TAB 2: INVENTORY & MULTI-LOCATION */
  }
      {activeTab === "inventory" && <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-base font-semibold text-[#111315]">
              Real-Time Branch Stock Levels
            </h2>
            <div className="flex flex-wrap gap-2">
              <button
    type="button"
    onClick={() => setShowTransfer(true)}
    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#111315] bg-white border border-neutral-300 rounded-lg hover:bg-neutral-50"
  >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                Transfer Stock
              </button>
              <button
    type="button"
    onClick={() => setShowNewProduct(true)}
    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#0D625B]"
  >
                <Plus className="w-3.5 h-3.5" />
                Add New SKU
              </button>
            </div>
          </div>

          <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-neutral-200 text-[11px] font-semibold text-neutral-500 bg-neutral-50">
                    <th className="py-3 px-4">Product &amp; Barcode</th>
                    <th className="py-3 px-4">Branch</th>
                    <th className="py-3 px-4 text-right">Cost</th>
                    <th className="py-3 px-4 text-right">Retail</th>
                    <th className="py-3 px-4 text-right">In Stock</th>
                    <th className="py-3 px-4 text-right">Restock</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 text-xs">
                  {scopedInventory.map((item) => {
    const prod = productsMap[item.productId];
    const isLow = item.quantity <= item.reorderLevel;
    return <tr key={item.id} className="hover:bg-neutral-50">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3">
                            {(item.photoUrl || prod?.photoUrl) && <img
      src={item.photoUrl || prod?.photoUrl}
      alt={item.productName}
      className="w-9 h-9 rounded-md object-cover border border-neutral-200 bg-neutral-100 shrink-0"
    />}
                            <div>
                              <p className="font-medium text-[#111315]">{item.productName}</p>
                              <p className="font-mono text-[11px] text-neutral-500">
                                {item.sku} · {item.barcode}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-neutral-600">
                          {locationsMap[item.locationId]?.name || item.locationId}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-neutral-500 tabular-nums">
                          {prod ? formatKES(prod.costPrice) : "\u2014"}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-medium tabular-nums">
                          {formatKES(item.sellingPrice)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold tabular-nums">
                          <span className={isLow ? "text-amber-700" : "text-[#0F766E]"}>
                            {item.quantity}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
      type="button"
      onClick={() => {
        setRestockTarget(item);
        setRestockQty("10");
      }}
      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#111315] bg-neutral-100 rounded-md hover:bg-neutral-200"
    >
                            <PackagePlus className="w-3.5 h-3.5" />
                            Add Stock
                          </button>
                        </td>
                      </tr>;
  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>}

      {
    /* TAB 3: SALES, UNPAID & CANCELLED ORDERS */
  }
      {activeTab === "orders" && <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
          <div className="p-3.5 sm:p-4 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-neutral-100 rounded-lg max-w-full">
              {["all", "paid", "unpaid", "cancelled"].map((f) => <button
    key={f}
    type="button"
    onClick={() => setOrderStatusFilter(f)}
    className={`px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-md capitalize ${orderStatusFilter === f ? "bg-white text-[#111315] shadow-xs" : "text-neutral-600 hover:text-[#111315]"}`}
  >
                  {f}
                </button>)}
            </div>
            <p className="text-xs text-neutral-500">
              Cancelled orders remain permanently archived with restock verification.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-neutral-200 text-[11px] font-semibold text-neutral-500 bg-neutral-50">
                  <th className="py-3 px-4">Receipt</th>
                  <th className="py-3 px-4">Branch &amp; Attendant</th>
                  <th className="py-3 px-4">Client</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 text-xs">
                {filteredOrders.map((sale) => <tr key={sale.id} className="hover:bg-neutral-50">
                    <td className="py-3 px-4 font-mono font-medium">{sale.receiptNumber}</td>
                    <td className="py-3 px-4">
                      <p className="text-[#111315]">
                        {locationsMap[sale.locationId]?.town || sale.locationId}
                      </p>
                      <p className="text-[11px] text-neutral-500">{sale.attendantName}</p>
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium">{sale.customerName}</p>
                      <p className="font-mono text-[11px] text-neutral-500">{sale.customerPhone}</p>
                    </td>
                    <td className="py-3 px-4">
                      {sale.orderStatus === "cancelled" ? <div>
                          <span className="font-semibold text-red-700">Cancelled</span>
                          <p className="text-[11px] text-neutral-500 max-w-[200px] truncate">
                            {sale.cancelReason}
                          </p>
                        </div> : sale.paymentStatus === "paid" ? <span className="font-medium text-[#0F766E] uppercase">
                          Paid · {sale.paymentMethod}
                        </span> : <span className="font-medium text-amber-700">Unpaid Credit</span>}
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
                        Receipt
                      </button>
                      {sale.orderStatus === "completed" && sale.paymentStatus === "unpaid" && <button
    type="button"
    onClick={() => {
      setSettlingOrder(sale);
      setSettleMethod("mpesa");
      setSettlePhone(sale.customerPhone || "");
      setSettleMpesaRef("");
    }}
    className="px-2.5 py-1.5 text-xs font-medium text-white bg-[#0F766E] rounded-md hover:bg-[#0D625B]"
  >
                          Collect Pay
                        </button>}
                      {sale.orderStatus === "completed" && <button
    type="button"
    onClick={() => {
      setCancellingOrder(sale);
      setCancelReason("");
    }}
    className="px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md"
  >
                          Cancel
                        </button>}
                    </td>
                  </tr>)}
              </tbody>
            </table>
          </div>
        </div>}

      {
    /* TAB 4: REPAIRS & TECHNICIAN ASSIGNMENT */
  }
      {activeTab === "repairs" && <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Wrench className="w-4 h-4 text-[#0F766E] shrink-0" />
              <h2 className="font-display text-base font-semibold text-[#111315]">
                Workshop Repairs &amp; Technician Assignment
              </h2>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-neutral-200 text-[11px] font-semibold text-neutral-500 bg-neutral-50">
                  <th className="py-3 px-4">Ticket</th>
                  <th className="py-3 px-4">Device &amp; Customer</th>
                  <th className="py-3 px-4">Assigned Technician</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Charge</th>
                  <th className="py-3 px-4 text-right">Ticket</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 text-xs">
                {scopedRepairs.map((rep) => <tr key={rep.id} className="hover:bg-neutral-50">
                    <td className="py-3 px-4 font-mono font-medium">{rep.ticketNumber}</td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-[#111315]">
                        {rep.deviceBrand} {rep.deviceModel}
                      </p>
                      <p className="text-[11px] text-neutral-500">
                        {rep.customerName} · {rep.customerPhone}
                      </p>
                    </td>
                    <td className="py-3 px-4">
                      <select
    value={rep.assignedTechnicianUid}
    disabled={busy}
    onChange={(e) => handleAssignTechnician(rep.id, e.target.value)}
    className="px-2.5 py-1.5 text-xs bg-white border border-neutral-300 rounded-md"
  >
                        <option value="">Unassigned Queue</option>
                        {technicians.map((t) => <option key={t.uid} value={t.uid}>
                            {t.displayName}
                          </option>)}
                      </select>
                    </td>
                    <td className="py-3 px-4">
                      <select
    value={rep.status}
    disabled={busy}
    onChange={async (e) => {
      await updateRepairJob({
        repairId: rep.id,
        updates: { status: e.target.value }
      });
      showToast("ok", `Updated ${rep.ticketNumber} status.`);
    }}
    className="px-2.5 py-1.5 text-xs bg-white border border-neutral-300 rounded-md capitalize"
  >
                        {[
    "received",
    "diagnosing",
    "awaiting_parts",
    "in_repair",
    "ready_for_pickup",
    "completed",
    "cancelled"
  ].map((st) => <option key={st} value={st}>
                            {st.replace(/_/g, " ")}
                          </option>)}
                      </select>
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums">
                      {formatKES(rep.finalCost)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
    type="button"
    onClick={() => setReceiptRepair(rep)}
    className="px-2.5 py-1.5 text-xs font-medium text-neutral-700 bg-neutral-100 rounded-md hover:bg-neutral-200"
  >
                        Print
                      </button>
                    </td>
                  </tr>)}
              </tbody>
            </table>
          </div>
        </div>}

      {
    /* TAB 5: STAFF DIRECTORY & STORE BRANCHES */
  }
      {activeTab === "staff" && <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {
    /* Authorize & Provision Staff Member */
  }
          <div className="lg:col-span-6 bg-white border border-neutral-200 rounded-xl p-5 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-neutral-100 pb-3">
              <div className="flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-[#0F766E]" />
                <h2 className="font-display text-base font-semibold text-[#111315]">
                  Staff &amp; Technician Credentials
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-1 p-1 bg-neutral-100 rounded-lg self-start max-w-full">
                <button
    type="button"
    onClick={() => {
      setStaffCreateMode("credentials");
      setStaffFormError(null);
    }}
    className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${staffCreateMode === "credentials" ? "bg-white text-[#111315] shadow-xs" : "text-neutral-600 hover:text-[#111315]"}`}
  >
                  Username &amp; Password
                </button>
                <button
    type="button"
    onClick={() => {
      setStaffCreateMode("google");
      setStaffFormError(null);
    }}
    className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${staffCreateMode === "google" ? "bg-white text-[#111315] shadow-xs" : "text-neutral-600 hover:text-[#111315]"}`}
  >
                  Google Email
                </button>
              </div>
            </div>

            {staffFormError && <div className="p-4 rounded-lg border border-red-200 bg-red-50 text-xs text-red-900">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold leading-relaxed">{staffFormError}</p>
                  <button
    type="button"
    onClick={() => setStaffFormError(null)}
    className="text-[11px] font-medium text-red-800 hover:underline shrink-0"
  >
                    Dismiss
                  </button>
                </div>
              </div>}

            {createdCredentialBanner && <div className="p-4 rounded-lg border border-emerald-200 bg-emerald-50 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <KeyRound className="w-4 h-4 text-emerald-800 shrink-0" />
                    <span className="text-xs font-semibold text-emerald-950 break-words">
                      {createdCredentialBanner.isReset ? `New Password Issued for ${createdCredentialBanner.fullName}` : `Login Credentials Created for ${createdCredentialBanner.fullName}`}
                    </span>
                  </div>
                  <button
    type="button"
    onClick={() => setCreatedCredentialBanner(null)}
    className="text-[11px] font-medium text-emerald-800 hover:underline shrink-0"
  >
                    Dismiss
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-white border border-emerald-200 rounded-md p-3 text-xs">
                  <div className="min-w-0">
                    <span className="text-[11px] text-neutral-500 block">Login Username</span>
                    <span className="font-mono font-bold text-[#111315] break-all">
                      {createdCredentialBanner.username}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <span className="text-[11px] text-neutral-500 block">Password</span>
                    <span className="font-mono font-bold text-[#111315] break-all">
                      {createdCredentialBanner.password}
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-emerald-900 leading-relaxed">
                  One-time view — copy or share these details now. For security, saved passwords are protected with one-way hashing and cannot be viewed again after closing this card.
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-emerald-900 capitalize">
                    Role: {createdCredentialBanner.role} · {createdCredentialBanner.branchName}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {onOpenStaffLoginScreen && <button
    type="button"
    onClick={onOpenStaffLoginScreen}
    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-medium text-white bg-[#0F766E] rounded-md hover:bg-[#0D625B]"
  >
                        Open Staff Login Screen
                      </button>}
                    <button
    type="button"
    onClick={() => {
      const text = `Ndei Mobile Staff Login
Name: ${createdCredentialBanner.fullName}
Role: ${createdCredentialBanner.role}
Username: ${createdCredentialBanner.username}
Password: ${createdCredentialBanner.password}`;
      navigator.clipboard?.writeText(text);
      setCopiedCreds(true);
    }}
    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-medium text-emerald-950 bg-white border border-emerald-300 rounded-md hover:bg-emerald-100"
  >
                      {copiedCreds ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedCreds ? "Copied" : "Copy Details"}
                    </button>
                  </div>
                </div>
              </div>}

            <form onSubmit={handleAddStaff} className="space-y-3">
              {staffCreateMode === "credentials" ? <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                        Login Username *
                      </label>
                      <input
    type="text"
    required
    value={staffUsername}
    onChange={(e) => setStaffUsername(e.target.value.replace(/\s+/g, ".").toLowerCase())}
    placeholder="e.g. grace.pos or david.tech"
    className="w-full px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
                      <p className="text-[10px] text-neutral-500 mt-1">
                        Letters, numbers, dots, underscores, or hyphens (min 3 chars).
                      </p>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                        Password (min 6 chars) *
                      </label>
                      <div className="flex items-center gap-1.5">
                        <div className="relative flex-1">
                          <input
    type={showStaffPassword ? "text" : "password"}
    required
    minLength={6}
    value={staffPassword}
    onChange={(e) => setStaffPassword(e.target.value)}
    placeholder="Set password"
    className="w-full pl-3 pr-8 py-2 text-xs font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
                          <button
    type="button"
    onClick={() => setShowStaffPassword((s) => !s)}
    className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700"
    aria-label={showStaffPassword ? "Hide password" : "Show password"}
  >
                            {showStaffPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                        <button
    type="button"
    onClick={generateStaffPassword}
    title="Generate random password"
    className="inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-medium text-neutral-700 bg-neutral-100 border border-neutral-200 rounded-lg hover:bg-neutral-200 shrink-0"
  >
                          <RefreshCw className="w-3 h-3" />
                          Gen
                        </button>
                      </div>
                    </div>
                  </div>
                  <input
    type="text"
    required
    value={staffName}
    onChange={(e) => setStaffName(e.target.value)}
    placeholder="Staff full name (e.g. Grace Wanjiru)"
    className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
                </> : <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
    type="email"
    required
    value={staffEmail}
    onChange={(e) => setStaffEmail(e.target.value)}
    placeholder="Staff Google email"
    className="px-3 py-2 text-xs border border-neutral-300 rounded-lg"
  />
                  <input
    type="text"
    required
    value={staffName}
    onChange={(e) => setStaffName(e.target.value)}
    placeholder="Full name"
    className="px-3 py-2 text-xs border border-neutral-300 rounded-lg"
  />
                </div>}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select
    value={staffRole}
    onChange={(e) => setStaffRole(e.target.value)}
    className="px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg"
  >
                  <option value="attendant">Shop Attendant</option>
                  <option value="technician">Repair Technician</option>
                  <option value="owner">Co-Owner / Admin</option>
                </select>
                <select
    value={staffBranch}
    onChange={(e) => setStaffBranch(e.target.value)}
    className="px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg"
  >
                  {locations.map((l) => <option key={l.id} value={l.id}>
                      {l.name}
                    </option>)}
                </select>
                <input
    type="text"
    value={staffSpecialty}
    onChange={(e) => setStaffSpecialty(e.target.value)}
    placeholder="Specialty (optional)"
    className="px-3 py-2 text-xs border border-neutral-300 rounded-lg"
  />
              </div>
              <button
    type="submit"
    disabled={busy}
    className="px-4 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#0D625B] disabled:opacity-50"
  >
                {busy ? "Saving Account..." : staffCreateMode === "credentials" ? "Create Staff Login Account" : "Authorize Google Email"}
              </button>
            </form>

            <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-3.5 py-2.5 flex items-start gap-2.5 text-[11px] text-neutral-600 leading-relaxed">
              <KeyRound className="w-3.5 h-3.5 text-[#0F766E] mt-0.5 shrink-0" />
              <span>
                Saved staff passwords are protected with one-way hashing and cannot be viewed once saved. If a staff member forgets theirs, click{" "}
                <strong className="font-semibold text-[#111315]">Reset Password</strong> to issue and copy a new password right away.
              </span>
            </div>

            <div className="divide-y divide-neutral-100 border-t border-neutral-100">
              {staffDirectory.map((member) => {
    const isPrimaryOwner = member.email === "ndurumwangi254@gmail.com";
    return <div
      key={member.email}
      className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 text-xs"
    >
                    <div className="min-w-0">
                      <p className="font-semibold text-[#111315] truncate">
                        {member.fullName}
                        {!member.active && <span className="ml-2 text-[11px] font-medium text-red-700">
                            (Suspended)
                          </span>}
                      </p>
                      <p className="font-mono text-[11px] text-neutral-500 truncate">
                        {member.username ? `Username: ${member.username}` : member.email}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 sm:gap-3">
                      <div className="text-left sm:text-right">
                        <span className="capitalize font-medium text-[#0F766E]">
                          {member.role}
                        </span>
                        <p className="text-[11px] text-neutral-500">
                          {locationsMap[member.locationId]?.town || member.locationId} ·{" "}
                          {member.authMethod === "terminal_password" || member.authMethod === "password" ? "Password Login" : "Google"}
                        </p>
                      </div>
                      {!isPrimaryOwner && <div className="flex flex-wrap items-center gap-1.5">
                          {(member.authMethod === "terminal_password" || member.authMethod === "password") && <button
      type="button"
      disabled={busy}
      onClick={() => {
        setEditingPasswordFor(member);
        setResetPasswordInput("");
      }}
      className="px-2 py-1 text-[11px] font-medium rounded-md border border-neutral-200 text-neutral-700 bg-white hover:bg-neutral-100 whitespace-nowrap"
    >
                              Reset Password
                            </button>}
                          <button
      type="button"
      disabled={busy}
      onClick={() => handleToggleStaffActive(member)}
      className={`px-2.5 py-1 text-[11px] font-medium rounded-md border whitespace-nowrap ${member.active ? "text-red-700 border-red-200 bg-red-50 hover:bg-red-100" : "text-[#0F766E] border-emerald-200 bg-emerald-50 hover:bg-emerald-100"}`}
    >
                            {member.active ? "Suspend" : "Activate"}
                          </button>
                          <button
      type="button"
      disabled={busy}
      onClick={() => handleRemoveStaff(member)}
      title="Remove staff member"
      className="p-1.5 text-neutral-400 hover:text-red-700 rounded-md hover:bg-red-50"
      aria-label={`Remove ${member.fullName}`}
    >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>}
                    </div>
                  </div>;
  })}
            </div>

            {editingPasswordFor && <form
    onSubmit={handleResetStaffPassword}
    className="p-4 rounded-lg border border-neutral-200 bg-neutral-50 space-y-3"
  >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#111315]">
                    Set New Password for {editingPasswordFor.fullName}
                  </span>
                  <button
    type="button"
    onClick={() => {
      setEditingPasswordFor(null);
      setResetPasswordInput("");
      setShowResetPassword(false);
    }}
    className="text-[11px] text-neutral-600 hover:underline"
  >
                    Cancel
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-0 w-full sm:w-auto sm:min-w-[180px]">
                    <input
    type={showResetPassword ? "text" : "password"}
    required
    minLength={6}
    value={resetPasswordInput}
    onChange={(e) => setResetPasswordInput(e.target.value)}
    placeholder="New password (min 6 chars)"
    className="w-full pl-3 pr-8 py-2 text-xs font-mono bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
                    <button
    type="button"
    onClick={() => setShowResetPassword((s) => !s)}
    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700"
    aria-label={showResetPassword ? "Hide new password" : "Show new password"}
  >
                      {showResetPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  <button
    type="button"
    onClick={generateResetPassword}
    className="inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-medium text-neutral-700 bg-white border border-neutral-300 rounded-lg hover:bg-neutral-100 whitespace-nowrap"
  >
                    <RefreshCw className="w-3 h-3" />
                    Generate
                  </button>
                  <button
    type="submit"
    disabled={busy}
    className="px-3.5 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#0D625B] disabled:opacity-50"
  >
                    {busy ? "Saving..." : "Save Password"}
                  </button>
                </div>
              </form>}
          </div>

          {
    /* Multi-Location Branch Expansion */
  }
          <div className="lg:col-span-6 bg-white border border-neutral-200 rounded-xl p-5 space-y-5">
            <div className="flex items-center gap-2 border-b border-neutral-100 pb-3">
              <Building2 className="w-4 h-4 text-[#0F766E]" />
              <h2 className="font-display text-base font-semibold text-[#111315]">
                Store Locations &amp; Expansion
              </h2>
            </div>

            <form onSubmit={handleAddLocation} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
    type="text"
    required
    value={locName}
    onChange={(e) => setLocName(e.target.value)}
    placeholder="Branch name (e.g. Othaya Kiosk)"
    className="px-3 py-2 text-xs border border-neutral-300 rounded-lg"
  />
                <input
    type="text"
    required
    value={locTown}
    onChange={(e) => setLocTown(e.target.value)}
    placeholder="Town (e.g. Othaya, Nyeri)"
    className="px-3 py-2 text-xs border border-neutral-300 rounded-lg"
  />
              </div>
              <input
    type="text"
    required
    value={locAddress}
    onChange={(e) => setLocAddress(e.target.value)}
    placeholder="Street address & landmark"
    className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg"
  />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
    type="text"
    required
    value={locPhone}
    onChange={(e) => setLocPhone(e.target.value)}
    placeholder="Branch phone"
    className="px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg"
  />
                <input
    type="text"
    required
    value={locHours}
    onChange={(e) => setLocHours(e.target.value)}
    placeholder="Opening hours"
    className="px-3 py-2 text-xs border border-neutral-300 rounded-lg"
  />
              </div>
              <button
    type="submit"
    disabled={busy}
    className="px-4 py-2 text-xs font-medium text-white bg-[#111315] rounded-lg hover:bg-neutral-800"
  >
                Add Store Location
              </button>
            </form>

            <div className="divide-y divide-neutral-100 border-t border-neutral-100">
              {locations.map((loc) => <div key={loc.id} className="py-3 text-xs space-y-0.5">
                  <p className="font-semibold text-[#111315]">{loc.name}</p>
                  <p className="text-neutral-600">{loc.address}</p>
                  <p className="font-mono text-[11px] text-neutral-500">
                    {loc.phone} · {loc.hours}
                  </p>
                </div>)}
            </div>
          </div>

          {
    /* M-Pesa Daraja Integration & Recent STK Transactions */
  }
          <div className="lg:col-span-12 bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-neutral-100 pb-3">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-[#0F766E]" />
                <div>
                  <h2 className="font-display text-base font-semibold text-[#111315]">
                    Staff Portal Unlock PIN
                  </h2>
                  <p className="text-xs text-neutral-500">
                    Require a 4-digit PIN before opening the Owner &amp; Staff login dashboard from the shop website. Only the owner can change or revoke it.
                  </p>
                </div>
              </div>
              <span
    className={`px-2.5 py-1 text-[11px] font-medium rounded-md border self-start sm:self-auto ${portalPinConfig.enabled ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-neutral-50 text-neutral-600 border-neutral-200"}`}
  >
                {portalPinLoading ? "Checking..." : portalPinConfig.enabled ? "PIN Lock Active" : "Not Set"}
              </span>
            </div>

            {portalPinError && <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800">
                {portalPinError}
              </div>}

            <form onSubmit={handleSavePortalPin} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-4">
                <label
    htmlFor="owner-portal-pin"
    className="block text-[11px] font-medium text-neutral-600 mb-1"
  >
                  {portalPinConfig.enabled ? "New 4-Digit PIN" : "Set 4-Digit PIN"}
                </label>
                <div className="relative">
                  <input
    id="owner-portal-pin"
    type={showPortalPinInput ? "text" : "password"}
    inputMode="numeric"
    pattern="\d{4}"
    maxLength={4}
    autoComplete="new-password"
    value={portalPinInput}
    onChange={(e) => {
      setPortalPinInput(e.target.value.replace(/\D/g, "").slice(0, 4));
      if (portalPinError) setPortalPinError(null);
    }}
    placeholder="4 digits"
    className="w-full pl-3 pr-9 py-2 text-xs font-mono tracking-[0.35em] border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
                  <button
    type="button"
    onClick={() => setShowPortalPinInput((s) => !s)}
    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700"
    aria-label={showPortalPinInput ? "Hide PIN" : "Show PIN"}
  >
                    {showPortalPinInput ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
              <div className="md:col-span-4">
                <label
    htmlFor="owner-portal-pin-confirm"
    className="block text-[11px] font-medium text-neutral-600 mb-1"
  >
                  Confirm 4-Digit PIN
                </label>
                <input
    id="owner-portal-pin-confirm"
    type={showPortalPinInput ? "text" : "password"}
    inputMode="numeric"
    pattern="\d{4}"
    maxLength={4}
    autoComplete="new-password"
    value={portalPinConfirm}
    onChange={(e) => {
      setPortalPinConfirm(e.target.value.replace(/\D/g, "").slice(0, 4));
      if (portalPinError) setPortalPinError(null);
    }}
    placeholder="Re-enter 4 digits"
    className="w-full px-3 py-2 text-xs font-mono tracking-[0.35em] border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
              </div>
              <div className="md:col-span-4 flex flex-wrap items-center gap-2">
                <button
    type="submit"
    disabled={portalPinBusy || portalPinInput.length !== 4}
    className="px-4 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#0D625B] disabled:opacity-50 whitespace-nowrap"
  >
                  {portalPinBusy ? "Saving..." : portalPinConfig.enabled ? "Update PIN" : "Enable PIN Lock"}
                </button>
                {portalPinConfig.enabled && <button
    type="button"
    disabled={portalPinBusy}
    onClick={() => void handleRemovePortalPin()}
    className="px-3 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 disabled:opacity-50 whitespace-nowrap"
  >
                    Revoke PIN
                  </button>}
              </div>
            </form>
            <p className="text-[11px] text-neutral-500 leading-relaxed">
              The PIN is stored as a one-way hash and cannot be viewed again once saved. Shoppers can browse the storefront normally while the Staff Portal button stays protected until this PIN is entered.
            </p>
          </div>

          <div className="lg:col-span-12 bg-white border border-neutral-200 rounded-xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-neutral-100 pb-3">
              <div className="flex items-center gap-2 min-w-0">
                <Smartphone className="w-4 h-4 text-[#0F766E] shrink-0" />
                <div className="min-w-0">
                  <h2 className="font-display text-base font-semibold text-[#111315]">
                    M-Pesa Daraja STK Push Integration
                  </h2>
                  <p className="text-xs text-neutral-500">
                    Direct Lipa na M-Pesa prompts sent to client phones during POS &amp; repair checkout.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {mpesaStatus && <span
    className={`px-2.5 py-1 text-[11px] font-mono rounded-md border ${mpesaStatus.configured ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-amber-50 text-amber-900 border-amber-200"}`}
  >
                    {mpesaStatus.configured ? `Connected (${mpesaStatus.env.toUpperCase()} \xB7 ${mpesaStatus.shortcodeMasked})` : "Secrets Needed"}
                  </span>}
                <button
    type="button"
    onClick={() => void loadMpesaStatus()}
    disabled={mpesaLoading}
    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-neutral-700 bg-neutral-100 rounded-lg hover:bg-neutral-200"
  >
                  <RefreshCw className={`w-3.5 h-3.5 ${mpesaLoading ? "animate-spin" : ""}`} />
                  Refresh
                </button>
              </div>
            </div>

            {mpesaStatus && !mpesaStatus.configured && <div className="p-4 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-950 space-y-1.5">
                <p className="font-semibold">
                  To activate live Safaricom M-Pesa prompts on customer phones, add these server secrets in Settings → Secrets:
                </p>
                <p className="font-mono text-[11px] text-amber-900">
                  {mpesaStatus.missingFields.join(" \xB7 ")} (plus optional MPESA_ENV=sandbox|production, MPESA_TRANSACTION_TYPE=CustomerPayBillOnline|CustomerBuyGoodsOnline, MPESA_TILL_NUMBER)
                </p>
                <p className="text-[11px] text-amber-800">
                  Manual M-Pesa confirmation code entry remains active at all counters in the meantime.
                </p>
              </div>}

            {mpesaStatus && mpesaStatus.recentTransactions.length > 0 && <div className="overflow-x-auto border border-neutral-200 rounded-lg">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-neutral-200 text-[11px] font-semibold text-neutral-500 bg-neutral-50">
                      <th className="py-2.5 px-3">Customer Phone</th>
                      <th className="py-2.5 px-3">Reference</th>
                      <th className="py-2.5 px-3">Initiated By</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3">M-Pesa Code</th>
                      <th className="py-2.5 px-3 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100 text-xs">
                    {mpesaStatus.recentTransactions.map((tx) => <tr key={tx.id} className="hover:bg-neutral-50">
                        <td className="py-2.5 px-3 font-mono">{tx.phone}</td>
                        <td className="py-2.5 px-3 font-mono text-neutral-600">{tx.accountReference}</td>
                        <td className="py-2.5 px-3 text-neutral-600">{tx.initiatedByName}</td>
                        <td className="py-2.5 px-3">
                          <span
    className={`capitalize font-medium ${tx.status === "paid" ? "text-[#0F766E]" : tx.status === "pending" ? "text-amber-700" : "text-red-700"}`}
  >
                            {tx.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono font-semibold text-[#111315]">
                          {tx.mpesaReceiptNumber || "\u2014"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums">
                          {formatKES(tx.amount)}
                        </td>
                      </tr>)}
                  </tbody>
                </table>
              </div>}
          </div>
        </div>}

      {
    /* Add New Product Modal */
  }
      {showNewProduct && <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
    onSubmit={handleAddProduct}
    className="bg-white border border-neutral-200 rounded-xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 space-y-4"
  >
            <h3 className="font-display text-base font-semibold text-[#111315]">
              Register New Product SKU
            </h3>

            <ProductPhotoField
    previewUrl={prodPhotoPreview}
    onChange={updateProdPhoto}
    disabled={busy}
  />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
    type="text"
    required
    value={prodName}
    onChange={(e) => setProdName(e.target.value)}
    placeholder="Product name"
    className="sm:col-span-2 px-3 py-2 text-xs border border-neutral-300 rounded-lg"
  />
              <input
    type="text"
    required
    value={prodSku}
    onChange={(e) => setProdSku(e.target.value.toUpperCase())}
    placeholder="SKU (e.g. NMA-CHG-009)"
    className="px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg"
  />
              <input
    type="text"
    required
    value={prodBarcode}
    onChange={(e) => setProdBarcode(e.target.value)}
    placeholder="Barcode (EAN-13 / UPC)"
    className="px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg"
  />
              <select
    value={prodCategory}
    onChange={(e) => setProdCategory(e.target.value)}
    className="px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg"
  >
                {CATEGORIES.map((c) => <option key={c} value={c}>
                    {c}
                  </option>)}
              </select>
              <input
    type="text"
    required
    value={prodBrand}
    onChange={(e) => setProdBrand(e.target.value)}
    placeholder="Brand (Anker, Oraimo...)"
    className="px-3 py-2 text-xs border border-neutral-300 rounded-lg"
  />
              <input
    type="number"
    required
    min={0}
    value={prodCost}
    onChange={(e) => setProdCost(e.target.value)}
    placeholder="Supplier Cost (KES)"
    className="px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg"
  />
              <input
    type="number"
    required
    min={0}
    value={prodPrice}
    onChange={(e) => setProdPrice(e.target.value)}
    placeholder="Selling Price (KES)"
    className="px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg"
  />
              <select
    value={prodBranch}
    onChange={(e) => setProdBranch(e.target.value)}
    className="px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg"
  >
                {locations.map((l) => <option key={l.id} value={l.id}>
                    Initial Stock Branch: {l.town}
                  </option>)}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input
    type="number"
    min={0}
    value={prodInitQty}
    onChange={(e) => setProdInitQty(e.target.value)}
    placeholder="Initial Qty"
    className="px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg"
  />
                <input
    type="number"
    min={0}
    value={prodReorder}
    onChange={(e) => setProdReorder(e.target.value)}
    placeholder="Reorder Lvl"
    className="px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg"
  />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
    type="button"
    onClick={resetNewProductModal}
    className="px-4 py-2 text-xs font-medium text-neutral-700 bg-neutral-100 rounded-lg"
  >
                Cancel
              </button>
              <button
    type="submit"
    disabled={busy}
    className="px-4 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-lg"
  >
                {busy ? "Saving..." : "Save SKU & Stock"}
              </button>
            </div>
          </form>
        </div>}

      {
    /* Restock Modal */
  }
      {restockTarget && <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
    onSubmit={handleRestock}
    className="bg-white border border-neutral-200 rounded-xl max-w-md w-full p-6 space-y-4"
  >
            <h3 className="font-display text-base font-semibold text-[#111315]">
              Add Stock — {restockTarget.productName}
            </h3>
            <p className="text-xs text-neutral-600">
              Branch: {locationsMap[restockTarget.locationId]?.name} · Current Qty:{" "}
              <span className="font-mono font-bold">{restockTarget.quantity}</span>
            </p>
            <input
    type="number"
    required
    min={1}
    value={restockQty}
    onChange={(e) => setRestockQty(e.target.value)}
    placeholder="Quantity received"
    className="w-full px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg"
  />
            <input
    type="text"
    value={restockRef}
    onChange={(e) => setRestockRef(e.target.value)}
    placeholder="Supplier Invoice / PO Reference"
    className="w-full px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg"
  />
            <input
    type="text"
    value={restockNote}
    onChange={(e) => setRestockNote(e.target.value)}
    placeholder="Note (e.g. Nairobi wholesale batch)"
    className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg"
  />
            <div className="flex justify-end gap-2">
              <button
    type="button"
    onClick={() => setRestockTarget(null)}
    className="px-4 py-2 text-xs font-medium text-neutral-700 bg-neutral-100 rounded-lg"
  >
                Cancel
              </button>
              <button
    type="submit"
    disabled={busy}
    className="px-4 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-lg"
  >
                Confirm Restock
              </button>
            </div>
          </form>
        </div>}

      {
    /* Transfer Stock Modal */
  }
      {showTransfer && <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
    onSubmit={handleTransfer}
    className="bg-white border border-neutral-200 rounded-xl max-w-md w-full p-6 space-y-4"
  >
            <h3 className="font-display text-base font-semibold text-[#111315]">
              Inter-Branch Stock Transfer
            </h3>
            <select
    required
    value={xferProductId}
    onChange={(e) => setXferProductId(e.target.value)}
    className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg"
  >
              <option value="">Select product SKU...</option>
              {products.map((p) => <option key={p.id} value={p.id}>
                  {p.name} ({p.sku})
                </option>)}
            </select>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 mb-1">From</label>
                <select
    value={xferFrom}
    onChange={(e) => setXferFrom(e.target.value)}
    className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg"
  >
                  {locations.map((l) => <option key={l.id} value={l.id}>
                      {l.town}
                    </option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 mb-1">To</label>
                <select
    value={xferTo}
    onChange={(e) => setXferTo(e.target.value)}
    className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg"
  >
                  {locations.map((l) => <option key={l.id} value={l.id}>
                      {l.town}
                    </option>)}
                </select>
              </div>
            </div>
            <input
    type="number"
    required
    min={1}
    value={xferQty}
    onChange={(e) => setXferQty(e.target.value)}
    placeholder="Quantity to transfer"
    className="w-full px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg"
  />
            <div className="flex justify-end gap-2">
              <button
    type="button"
    onClick={() => setShowTransfer(false)}
    className="px-4 py-2 text-xs font-medium text-neutral-700 bg-neutral-100 rounded-lg"
  >
                Cancel
              </button>
              <button
    type="submit"
    disabled={busy}
    className="px-4 py-2 text-xs font-medium text-white bg-[#111315] rounded-lg"
  >
                Execute Transfer
              </button>
            </div>
          </form>
        </div>}

      {
    /* Owner Cancel Order Modal */
  }
      {cancellingOrder && <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
    onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      try {
        await cancelWrongSale({
          sale: cancellingOrder,
          cancelReason,
          cancelledByUid: profile.uid,
          cancelledByName: profile.displayName
        });
        showToast("ok", `Order ${cancellingOrder.receiptNumber} cancelled & restocked.`);
        setCancellingOrder(null);
      } catch (err) {
        showToast("err", err instanceof Error ? err.message : "Cancel failed.");
      } finally {
        setBusy(false);
      }
    }}
    className="bg-white border border-neutral-200 rounded-xl max-w-md w-full p-6 space-y-4"
  >
            <h3 className="font-display text-base font-semibold text-red-800">
              Cancel Order ({cancellingOrder.receiptNumber})
            </h3>
            <textarea
    rows={3}
    required
    minLength={3}
    value={cancelReason}
    onChange={(e) => setCancelReason(e.target.value)}
    placeholder="Enter reason for order cancellation..."
    className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg"
  />
            <div className="flex justify-end gap-2">
              <button
    type="button"
    onClick={() => setCancellingOrder(null)}
    className="px-4 py-2 text-xs font-medium text-neutral-700 bg-neutral-100 rounded-lg"
  >
                Close
              </button>
              <button
    type="submit"
    disabled={busy}
    className="px-4 py-2 text-xs font-medium text-white bg-red-700 rounded-lg"
  >
                Confirm Cancel &amp; Restock
              </button>
            </div>
          </form>
        </div>}

      {
    /* Owner Settle Unpaid Order Modal */
  }
      {settlingOrder && <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
    onSubmit={async (e) => {
      e.preventDefault();
      if (settleMethod === "mpesa" && !settleMpesaRef.trim()) {
        showToast("err", "Send an M-Pesa prompt or enter the M-Pesa confirmation code.");
        return;
      }
      setBusy(true);
      try {
        await settleUnpaidSale({
          saleId: settlingOrder.id,
          paymentMethod: settleMethod,
          mpesaRef: settleMethod === "mpesa" ? settleMpesaRef : "",
          amountReceived: settleMethod === "cash" ? settlingOrder.totalAmount : 0,
          changeDue: 0,
          settledByUid: profile.uid,
          settledByName: profile.displayName
        });
        showToast("ok", `Marked ${settlingOrder.receiptNumber} as paid.`);
        setSettlingOrder(null);
        setSettleMpesaRef("");
      } catch (err) {
        showToast("err", err instanceof Error ? err.message : "Settlement failed.");
      } finally {
        setBusy(false);
      }
    }}
    className="bg-white border border-neutral-200 rounded-xl max-w-md w-full p-6 space-y-4"
  >
            <h3 className="font-display text-base font-semibold text-[#111315]">
              Collect Payment ({settlingOrder.receiptNumber})
            </h3>
            <p className="text-xs text-neutral-600">
              Customer: <span className="font-semibold">{settlingOrder.customerName}</span> · Due:{" "}
              <span className="font-mono font-bold text-[#111315]">
                {formatKES(settlingOrder.totalAmount)}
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
    amount={settlingOrder.totalAmount}
    phone={settlePhone}
    onPhoneChange={setSettlePhone}
    mpesaRef={settleMpesaRef}
    onMpesaRefChange={setSettleMpesaRef}
    accountReference={settlingOrder.receiptNumber}
    transactionDesc="Credit Settle"
    contextType="credit_settle"
    referenceId={settlingOrder.id}
    disabled={busy}
    onPaymentConfirmed={async (receipt) => {
      if (busy) return;
      setBusy(true);
      try {
        await settleUnpaidSale({
          saleId: settlingOrder.id,
          paymentMethod: "mpesa",
          mpesaRef: receipt,
          amountReceived: 0,
          changeDue: 0,
          settledByUid: profile.uid,
          settledByName: profile.displayName
        });
        showToast("ok", `M-Pesa confirmed! ${settlingOrder.receiptNumber} marked as paid.`);
        setSettlingOrder(null);
        setSettleMpesaRef("");
      } catch (err) {
        showToast("err", err instanceof Error ? err.message : "Settlement failed.");
      } finally {
        setBusy(false);
      }
    }}
  />}
            <div className="flex justify-end gap-2 pt-2">
              <button
    type="button"
    onClick={() => setSettlingOrder(null)}
    className="px-4 py-2 text-xs font-medium text-neutral-700 bg-neutral-100 rounded-lg"
  >
                Cancel
              </button>
              <button
    type="submit"
    disabled={busy}
    className="px-4 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#0D625B]"
  >
                {busy ? "Saving..." : "Confirm Paid"}
              </button>
            </div>
          </form>
        </div>}

      <ReceiptModal
    sale={receiptSale}
    repair={receiptRepair}
    location={receiptSale ? locationsMap[receiptSale.locationId] : receiptRepair ? locationsMap[receiptRepair.locationId] : void 0}
    onClose={() => {
      setReceiptSale(null);
      setReceiptRepair(null);
    }}
  />
    </div>;
};
export {
  OwnerDashboard
};
