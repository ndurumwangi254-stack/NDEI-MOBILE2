import { useMemo, useState } from "react";
import { PackagePlus, Printer, Search, Wrench } from "lucide-react";
import { consumeRepairPart, formatKES, updateRepairJob } from "../lib/posService";
import { ReceiptModal } from "./ReceiptModal";
const STATUS_OPTIONS = [
  { value: "received", label: "Received" },
  { value: "diagnosing", label: "Diagnosing" },
  { value: "awaiting_parts", label: "Awaiting Parts" },
  { value: "in_repair", label: "In Repair" },
  { value: "ready_for_pickup", label: "Ready for Pickup" },
  { value: "completed", label: "Completed" }
];
const TechnicianDashboard = ({
  profile,
  locations,
  repairs,
  inventory
}) => {
  const [filterMode, setFilterMode] = useState("all");
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedRepairId, setSelectedRepairId] = useState(null);
  const [notesDraft, setNotesDraft] = useState("");
  const [finalCostDraft, setFinalCostDraft] = useState("");
  const [statusDraft, setStatusDraft] = useState("diagnosing");
  const [partInventoryId, setPartInventoryId] = useState("");
  const [partQty, setPartQty] = useState("1");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [printingRepair, setPrintingRepair] = useState(null);
  const locationsMap = useMemo(() => {
    const m = {};
    locations.forEach((l) => {
      m[l.id] = l;
    });
    return m;
  }, [locations]);
  const activeRepair = useMemo(
    () => repairs.find((r) => r.id === selectedRepairId) || null,
    [repairs, selectedRepairId]
  );
  const branchParts = useMemo(() => {
    if (!activeRepair) return [];
    return inventory.filter(
      (i) => i.locationId === activeRepair.locationId && i.quantity > 0
    );
  }, [inventory, activeRepair]);
  const filteredRepairs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return repairs.filter((r) => {
      if (filterMode === "mine" && r.assignedTechnicianUid !== profile.uid && r.assignedTechnicianName !== profile.displayName) {
        return false;
      }
      if (filterMode === "unassigned" && r.assignedTechnicianUid !== "") return false;
      if (filterMode === "ready" && r.status !== "ready_for_pickup") return false;
      if (!q) return true;
      return r.ticketNumber.toLowerCase().includes(q) || r.deviceModel.toLowerCase().includes(q) || r.deviceBrand.toLowerCase().includes(q) || r.customerName.toLowerCase().includes(q);
    });
  }, [repairs, filterMode, searchTerm, profile.uid, profile.displayName]);
  const openTicket = (rep) => {
    setSelectedRepairId(rep.id);
    setNotesDraft(rep.diagnosisNotes || "");
    setFinalCostDraft(String(rep.finalCost ?? rep.estimatedCost ?? 0));
    setStatusDraft(rep.status);
    setPartInventoryId("");
    setPartQty("1");
  };
  const handleClaimTicket = async (rep) => {
    setBusy(true);
    try {
      await updateRepairJob({
        repairId: rep.id,
        updates: {
          assignedTechnicianUid: profile.uid,
          assignedTechnicianName: profile.displayName,
          status: rep.status === "received" ? "diagnosing" : rep.status
        }
      });
      setNotice({ type: "ok", text: `Claimed ticket ${rep.ticketNumber}.` });
      openTicket({
        ...rep,
        assignedTechnicianUid: profile.uid,
        assignedTechnicianName: profile.displayName
      });
    } catch (err) {
      setNotice({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to claim ticket."
      });
    } finally {
      setBusy(false);
    }
  };
  const handleSaveDiagnosis = async (e) => {
    e.preventDefault();
    if (!activeRepair) return;
    setBusy(true);
    try {
      const updates = {
        status: statusDraft,
        diagnosisNotes: notesDraft.trim().slice(0, 500),
        finalCost: Math.max(0, Number(finalCostDraft) || 0)
      };
      if (!activeRepair.assignedTechnicianUid && profile.role === "technician") {
        updates.assignedTechnicianUid = profile.uid;
        updates.assignedTechnicianName = profile.displayName;
      }
      await updateRepairJob({
        repairId: activeRepair.id,
        updates
      });
      setNotice({ type: "ok", text: `Saved updates for ${activeRepair.ticketNumber}.` });
    } catch (err) {
      setNotice({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to update ticket."
      });
    } finally {
      setBusy(false);
    }
  };
  const handleConsumePart = async () => {
    if (!activeRepair || !partInventoryId) return;
    const inv = branchParts.find((i) => i.id === partInventoryId);
    if (!inv) return;
    setBusy(true);
    try {
      await consumeRepairPart({
        repair: activeRepair,
        inventory: inv,
        quantity: Math.max(1, Number(partQty) || 1),
        staffUid: profile.uid,
        staffName: profile.displayName
      });
      setFinalCostDraft(String((activeRepair.finalCost || 0) + inv.sellingPrice * (Number(partQty) || 1)));
      setPartInventoryId("");
      setPartQty("1");
      setNotice({ type: "ok", text: `Deducted ${inv.productName} from branch stock.` });
    } catch (err) {
      setNotice({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to add spare part."
      });
    } finally {
      setBusy(false);
    }
  };
  const myCount = repairs.filter((r) => r.assignedTechnicianUid === profile.uid).length;
  const unassignedCount = repairs.filter((r) => r.assignedTechnicianUid === "").length;
  const inProgressCount = repairs.filter(
    (r) => ["diagnosing", "awaiting_parts", "in_repair"].includes(r.status)
  ).length;
  const readyCount = repairs.filter((r) => r.status === "ready_for_pickup").length;
  return <div className="space-y-6">
      {
    /* Bench KPI Strip */
  }
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white border border-neutral-200 rounded-xl p-3.5 sm:p-5 min-w-0">
          <p className="text-xs text-neutral-500 mb-1">Assigned to Me</p>
          <p className="font-mono text-xl sm:text-2xl font-bold text-[#111315] tabular-nums">{myCount}</p>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-3.5 sm:p-5 min-w-0">
          <p className="text-xs text-neutral-500 mb-1">Unassigned Queue</p>
          <p className="font-mono text-xl sm:text-2xl font-bold text-amber-700 tabular-nums">
            {unassignedCount}
          </p>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-3.5 sm:p-5 min-w-0">
          <p className="text-xs text-neutral-500 mb-1">Active Bench Work</p>
          <p className="font-mono text-xl sm:text-2xl font-bold text-[#111315] tabular-nums">
            {inProgressCount}
          </p>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-3.5 sm:p-5 min-w-0">
          <p className="text-xs text-neutral-500 mb-1">Ready for Pickup</p>
          <p className="font-mono text-xl sm:text-2xl font-bold text-[#0F766E] tabular-nums">{readyCount}</p>
        </div>
      </div>

      {notice && <div
    className={`px-4 py-3 rounded-xl border text-xs font-medium ${notice.type === "ok" ? "bg-emerald-50 border-emerald-200 text-emerald-900" : "bg-red-50 border-red-200 text-red-900"}`}
  >
          {notice.text}
        </div>}

      {
    /* Filter Toolbar */
  }
      <div className="bg-white border border-neutral-200 rounded-xl p-3 sm:p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-neutral-100 rounded-lg max-w-full">
          {[
    { id: "all", label: "All Bench Jobs" },
    { id: "mine", label: "My Assigned" },
    { id: "unassigned", label: "Unassigned Queue" },
    { id: "ready", label: "Ready for Pickup" }
  ].map((tab) => <button
    key={tab.id}
    type="button"
    onClick={() => setFilterMode(tab.id)}
    className={`px-2.5 sm:px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${filterMode === tab.id ? "bg-white text-[#111315] shadow-xs" : "text-neutral-600 hover:text-[#111315]"}`}
  >
              {tab.label}
            </button>)}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
    type="text"
    value={searchTerm}
    onChange={(e) => setSearchTerm(e.target.value)}
    placeholder="Search ticket #, device, or client..."
    className="w-full pl-9 pr-3 py-2 text-xs border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {
    /* Repair Queue Table */
  }
        <div className="lg:col-span-7 bg-white border border-neutral-200 rounded-xl overflow-hidden">
          {filteredRepairs.length === 0 ? <div className="p-12 text-center text-sm text-neutral-500">
              No repair jobs match this filter.
            </div> : <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-neutral-200 text-[11px] font-semibold text-neutral-500 bg-neutral-50">
                    <th className="py-3 px-4">Ticket</th>
                    <th className="py-3 px-4">Device &amp; Fault</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 text-xs">
                  {filteredRepairs.map((rep) => {
    const isSelected = selectedRepairId === rep.id;
    return <tr
      key={rep.id}
      className={`transition-colors ${isSelected ? "bg-[#0F766E]/5" : "hover:bg-neutral-50"}`}
    >
                        <td className="py-3 px-4">
                          <p className="font-mono font-semibold text-[#111315]">
                            {rep.ticketNumber}
                          </p>
                          <p className="text-[11px] text-neutral-500">{rep.customerName}</p>
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-medium text-[#111315]">
                            {rep.deviceBrand} {rep.deviceModel}
                          </p>
                          <p className="text-[11px] text-neutral-500 max-w-[240px] truncate">
                            {rep.issueDescription}
                          </p>
                        </td>
                        <td className="py-3 px-4">
                          <span className="capitalize font-medium text-[#111315]">
                            {rep.status.replace(/_/g, " ")}
                          </span>
                          <p className="text-[11px] text-neutral-500">
                            {rep.assignedTechnicianName || "Unassigned"}
                          </p>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                          {rep.assignedTechnicianUid === "" && <button
      type="button"
      disabled={busy}
      onClick={() => handleClaimTicket(rep)}
      className="px-2.5 py-1.5 text-xs font-medium text-white bg-[#0F766E] rounded-md hover:bg-[#0D625B]"
    >
                              Claim
                            </button>}
                          <button
      type="button"
      onClick={() => openTicket(rep)}
      className="px-2.5 py-1.5 text-xs font-medium text-[#111315] bg-neutral-100 rounded-md hover:bg-neutral-200"
    >
                            Work On
                          </button>
                        </td>
                      </tr>;
  })}
                </tbody>
              </table>
            </div>}
        </div>

        {
    /* Active Ticket Workbench */
  }
        <div className="lg:col-span-5 bg-white border border-neutral-200 rounded-xl p-5">
          {!activeRepair ? <div className="py-16 text-center space-y-2">
              <Wrench className="w-8 h-8 text-neutral-300 mx-auto" />
              <p className="text-sm font-medium text-neutral-700">Select a repair ticket</p>
              <p className="text-xs text-neutral-500">
                Choose any job on the left to update diagnostics, log parts used, or advance status.
              </p>
            </div> : <form onSubmit={handleSaveDiagnosis} className="space-y-4">
              <div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-3 border-b border-neutral-100 pb-3">
                <div className="min-w-0">
                  <p className="font-mono text-xs font-semibold text-[#0F766E]">
                    {activeRepair.ticketNumber}
                  </p>
                  <h3 className="font-display text-base font-bold text-[#111315] break-words">
                    {activeRepair.deviceBrand} {activeRepair.deviceModel}
                  </h3>
                  <p className="text-xs text-neutral-500 break-words">
                    Client: {activeRepair.customerName} · {activeRepair.customerPhone}
                  </p>
                </div>
                <button
    type="button"
    onClick={() => setPrintingRepair(activeRepair)}
    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-700 bg-neutral-100 rounded-lg hover:bg-neutral-200"
  >
                  <Printer className="w-3.5 h-3.5" />
                  Ticket
                </button>
              </div>

              <div className="p-3 rounded-lg bg-neutral-50 border border-neutral-200 text-xs text-neutral-700 space-y-1">
                <p>
                  <span className="font-semibold">Reported Fault:</span>{" "}
                  {activeRepair.issueDescription}
                </p>
                {activeRepair.imeiOrSerial && <p className="font-mono text-[11px] text-neutral-500">
                    IMEI/Serial: {activeRepair.imeiOrSerial}
                  </p>}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                    Repair Stage
                  </label>
                  <select
    value={statusDraft}
    onChange={(e) => setStatusDraft(e.target.value)}
    className="w-full px-3 py-2 text-xs font-medium bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  >
                    {STATUS_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>)}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                    Final Charge (KES)
                  </label>
                  <input
    type="number"
    min={0}
    value={finalCostDraft}
    onChange={(e) => setFinalCostDraft(e.target.value)}
    className="w-full px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                  Technician Diagnosis &amp; Repair Notes
                </label>
                <textarea
    rows={3}
    value={notesDraft}
    onChange={(e) => setNotesDraft(e.target.value)}
    placeholder="Record diagnostic findings, component health, and warranty notes..."
    className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
              </div>

              {
    /* Deduct Spare Parts from Branch Inventory */
  }
              <div className="pt-3 border-t border-neutral-100 space-y-2.5">
                <p className="text-[11px] font-semibold text-neutral-700">
                  Consume Spare Part from Branch Stock
                </p>
                <div className="flex flex-wrap sm:flex-nowrap gap-2">
                  <select
    value={partInventoryId}
    onChange={(e) => setPartInventoryId(e.target.value)}
    className="w-full sm:w-auto sm:flex-1 min-w-0 px-2.5 py-2 text-xs bg-white border border-neutral-300 rounded-lg"
  >
                    <option value="">Select spare part / accessory...</option>
                    {branchParts.map((item) => <option key={item.id} value={item.id}>
                        {item.productName} ({item.quantity} left · {formatKES(item.sellingPrice)})
                      </option>)}
                  </select>
                  <input
    type="number"
    min={1}
    value={partQty}
    onChange={(e) => setPartQty(e.target.value)}
    className="w-16 sm:w-14 px-2 py-2 text-xs font-mono border border-neutral-300 rounded-lg text-center"
  />
                  <button
    type="button"
    disabled={busy || !partInventoryId}
    onClick={handleConsumePart}
    className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-white bg-neutral-900 rounded-lg hover:bg-neutral-800 disabled:opacity-40 whitespace-nowrap"
  >
                    <PackagePlus className="w-3.5 h-3.5" />
                    Use
                  </button>
                </div>

                {activeRepair.partsUsed && activeRepair.partsUsed.length > 0 && <div className="space-y-1 bg-neutral-50 rounded-lg p-2.5 text-[11px]">
                    {activeRepair.partsUsed.map((part, idx) => <div key={idx} className="flex justify-between text-neutral-700">
                        <span>
                          {part.quantity}× {part.productName}
                        </span>
                        <span className="font-mono">
                          {formatKES(part.quantity * part.unitCost)}
                        </span>
                      </div>)}
                  </div>}
              </div>

              <button
    type="submit"
    disabled={busy}
    className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#0D625B] disabled:opacity-50"
  >
                {busy ? "Saving..." : "Save Repair Update"}
              </button>
            </form>}
        </div>
      </div>

      <ReceiptModal
    repair={printingRepair}
    location={printingRepair ? locationsMap[printingRepair.locationId] : void 0}
    onClose={() => setPrintingRepair(null)}
  />
    </div>;
};
export {
  TechnicianDashboard
};
