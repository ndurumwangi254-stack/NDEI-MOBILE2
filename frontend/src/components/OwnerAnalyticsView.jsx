import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  Download,
  PackagePlus
} from "lucide-react";
import { formatKES } from "../lib/posService";
const REPAIR_STAGE_LABELS = [
  { status: "received", label: "Received" },
  { status: "diagnosing", label: "Diagnosing" },
  { status: "awaiting_parts", label: "Awaiting Parts" },
  { status: "in_repair", label: "In Repair" },
  { status: "ready_for_pickup", label: "Ready Pickup" },
  { status: "completed", label: "Completed" }
];
function toMillis(ts) {
  if (!ts || typeof ts.toMillis !== "function") return 0;
  return ts.toMillis();
}
function dayKeyFromMs(ms) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function shortDateLabel(dayKey) {
  const [y, m, d] = dayKey.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString("en-KE", { month: "short", day: "numeric" });
}
function csvCell(val) {
  const s = String(val).replace(/"/g, '""');
  return `"${s}"`;
}
const OwnerAnalyticsView = ({
  locations,
  products,
  inventory,
  allInventory,
  movements,
  sales,
  allSales,
  repairs,
  allRepairs,
  staffDirectory,
  branchFilter,
  onChangeBranchFilter,
  onOpenRestock,
  onOpenOrdersTab,
  onOpenRepairsTab
}) => {
  const [timeRange, setTimeRange] = useState("30d");
  const [chartMetric, setChartMetric] = useState("revenue");
  const [hoveredDayIndex, setHoveredDayIndex] = useState(null);
  const [catalogMode, setCatalogMode] = useState("skus");
  const [oversightMode, setOversightMode] = useState("alerts");
  const [movementTypeFilter, setMovementTypeFilter] = useState("all");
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
  const cutoffMs = useMemo(() => {
    if (timeRange === "all") return 0;
    const days = timeRange === "7d" ? 7 : 30;
    return Date.now() - days * 864e5;
  }, [timeRange]);
  const windowedSales = useMemo(() => {
    if (cutoffMs === 0) return sales;
    return sales.filter((s) => {
      const ms = toMillis(s.createdAt);
      return ms === 0 || ms >= cutoffMs;
    });
  }, [sales, cutoffMs]);
  const windowedRepairs = useMemo(() => {
    if (cutoffMs === 0) return repairs;
    return repairs.filter((r) => {
      const ms = toMillis(r.createdAt);
      return ms === 0 || ms >= cutoffMs;
    });
  }, [repairs, cutoffMs]);
  const windowedMovements = useMemo(() => {
    const scoped = branchFilter === "all" ? movements : movements.filter((m) => m.locationId === branchFilter);
    const byTime = cutoffMs === 0 ? scoped : scoped.filter((m) => {
      const ms = toMillis(m.createdAt);
      return ms === 0 || ms >= cutoffMs;
    });
    if (movementTypeFilter === "all") return byTime;
    return byTime.filter((m) => m.type === movementTypeFilter);
  }, [movements, branchFilter, cutoffMs, movementTypeFilter]);
  const summary = useMemo(() => {
    const completed = windowedSales.filter((s) => s.orderStatus === "completed");
    const paidSales = completed.filter((s) => s.paymentStatus === "paid");
    const unpaidSales = completed.filter((s) => s.paymentStatus === "unpaid");
    const cancelledSales = windowedSales.filter((s) => s.orderStatus === "cancelled");
    const posRevenue = paidSales.reduce((sum, s) => sum + s.totalAmount, 0);
    const repairRevenue = windowedRepairs.filter((r) => r.paymentStatus === "paid" && r.status !== "cancelled").reduce((sum, r) => sum + r.finalCost, 0);
    let estCogs = 0;
    for (const s of paidSales) {
      for (const line of s.items) {
        const prod = productsMap[line.productId];
        estCogs += (line.costPrice ?? prod?.costPrice ?? 0) * line.quantity;
      }
    }
    const totalRevenue = posRevenue + repairRevenue;
    const estGrossProfit = posRevenue - estCogs + repairRevenue;
    const grossMarginPct = totalRevenue > 0 ? Math.round(estGrossProfit / totalRevenue * 1e3) / 10 : 0;
    const avgOrderValue = completed.length > 0 ? Math.round(completed.reduce((sum, s) => sum + s.totalAmount, 0) / completed.length) : 0;
    const unpaidSalesAmount = unpaidSales.reduce((sum, s) => sum + s.totalAmount, 0);
    const unpaidRepairsAmount = windowedRepairs.filter((r) => r.paymentStatus === "unpaid" && r.status !== "cancelled").reduce((sum, r) => sum + r.finalCost, 0);
    const totalUnpaid = unpaidSalesAmount + unpaidRepairsAmount;
    const totalBilled = totalRevenue + totalUnpaid;
    const collectionRatePct = totalBilled > 0 ? Math.round(totalRevenue / totalBilled * 1e3) / 10 : 100;
    let inventoryRetailVal = 0;
    let inventoryCostVal = 0;
    let totalUnitsInStock = 0;
    for (const item of inventory) {
      totalUnitsInStock += item.quantity;
      inventoryRetailVal += item.quantity * item.sellingPrice;
      const prod = productsMap[item.productId];
      inventoryCostVal += item.quantity * (prod?.costPrice ?? 0);
    }
    const paymentChannels = {
      mpesa: 0,
      cash: 0,
      card: 0,
      credit: 0
    };
    completed.forEach((s) => {
      paymentChannels[s.paymentMethod] += s.totalAmount;
    });
    return {
      posRevenue,
      repairRevenue,
      totalRevenue,
      estGrossProfit,
      grossMarginPct,
      avgOrderValue,
      completedCount: completed.length,
      paidCount: paidSales.length,
      unpaidCount: unpaidSales.length,
      cancelledCount: cancelledSales.length,
      cancelledTotal: cancelledSales.reduce((sum, s) => sum + s.totalAmount, 0),
      totalUnpaid,
      collectionRatePct,
      inventoryRetailVal,
      inventoryCostVal,
      totalUnitsInStock,
      paymentChannels
    };
  }, [windowedSales, windowedRepairs, inventory, productsMap]);
  const dailySeries = useMemo(() => {
    const bucketDays = timeRange === "7d" ? 7 : 14;
    const today = /* @__PURE__ */ new Date();
    today.setHours(0, 0, 0, 0);
    const dayKeys = [];
    const map = /* @__PURE__ */ new Map();
    for (let i = bucketDays - 1; i >= 0; i--) {
      const d = new Date(today.getTime() - i * 864e5);
      const key = dayKeyFromMs(d.getTime());
      dayKeys.push(key);
      map.set(key, {
        dayKey: key,
        label: shortDateLabel(key),
        posRevenue: 0,
        repairRevenue: 0,
        orders: 0
      });
    }
    for (const s of windowedSales) {
      if (s.orderStatus === "cancelled") continue;
      const ms = toMillis(s.createdAt) || Date.now();
      const key = dayKeyFromMs(ms);
      const bucket = map.get(key);
      if (bucket) {
        bucket.orders += 1;
        if (s.paymentStatus === "paid") {
          bucket.posRevenue += s.totalAmount;
        }
      }
    }
    for (const r of windowedRepairs) {
      if (r.status === "cancelled" || r.paymentStatus !== "paid") continue;
      const ms = toMillis(r.updatedAt || r.createdAt) || Date.now();
      const key = dayKeyFromMs(ms);
      const bucket = map.get(key);
      if (bucket) {
        bucket.repairRevenue += r.finalCost;
      }
    }
    return dayKeys.map((k) => map.get(k));
  }, [windowedSales, windowedRepairs, timeRange]);
  const maxChartValue = useMemo(() => {
    if (chartMetric === "orders") {
      return Math.max(4, ...dailySeries.map((d) => d.orders));
    }
    return Math.max(1e3, ...dailySeries.map((d) => d.posRevenue + d.repairRevenue));
  }, [dailySeries, chartMetric]);
  const branchComparison = useMemo(() => {
    const rows = locations.map((loc) => {
      const bSales = allSales.filter((s) => {
        if (s.locationId !== loc.id) return false;
        if (cutoffMs === 0) return true;
        const ms = toMillis(s.createdAt);
        return ms === 0 || ms >= cutoffMs;
      });
      const bRepairs = allRepairs.filter((r) => {
        if (r.locationId !== loc.id) return false;
        if (cutoffMs === 0) return true;
        const ms = toMillis(r.createdAt);
        return ms === 0 || ms >= cutoffMs;
      });
      const bInv = allInventory.filter((i) => i.locationId === loc.id);
      const paidPos = bSales.filter((s) => s.orderStatus === "completed" && s.paymentStatus === "paid").reduce((sum, s) => sum + s.totalAmount, 0);
      const paidRep = bRepairs.filter((r) => r.paymentStatus === "paid" && r.status !== "cancelled").reduce((sum, r) => sum + r.finalCost, 0);
      const unpaidAmt = bSales.filter((s) => s.orderStatus === "completed" && s.paymentStatus === "unpaid").reduce((sum, s) => sum + s.totalAmount, 0) + bRepairs.filter((r) => r.paymentStatus === "unpaid" && r.status !== "cancelled").reduce((sum, r) => sum + r.finalCost, 0);
      const completedOrders = bSales.filter((s) => s.orderStatus === "completed").length;
      const activeRepairs = bRepairs.filter(
        (r) => !["completed", "cancelled"].includes(r.status)
      ).length;
      const lowStock = bInv.filter((i) => i.quantity <= i.reorderLevel).length;
      const units = bInv.reduce((sum, i) => sum + i.quantity, 0);
      return {
        location: loc,
        revenue: paidPos + paidRep,
        unpaidAmt,
        completedOrders,
        activeRepairs,
        lowStock,
        units
      };
    });
    const totalBranchRevenue = Math.max(
      1,
      rows.reduce((sum, r) => sum + r.revenue, 0)
    );
    return rows.map((r) => ({
      ...r,
      sharePct: Math.round(r.revenue / totalBranchRevenue * 100)
    })).sort((a, b) => b.revenue - a.revenue);
  }, [locations, allSales, allRepairs, allInventory, cutoffMs]);
  const catalogBreakdown = useMemo(() => {
    const skuMap = /* @__PURE__ */ new Map();
    const catMap = /* @__PURE__ */ new Map();
    for (const s of windowedSales) {
      if (s.orderStatus !== "completed" || s.paymentStatus !== "paid") continue;
      for (const line of s.items) {
        const prod = productsMap[line.productId];
        const unitCost = line.costPrice ?? prod?.costPrice ?? 0;
        const lineProfit = line.lineTotal - unitCost * line.quantity;
        const existingSku = skuMap.get(line.productId) || {
          productId: line.productId,
          name: line.productName,
          sku: line.sku,
          units: 0,
          revenue: 0,
          profit: 0
        };
        existingSku.units += line.quantity;
        existingSku.revenue += line.lineTotal;
        existingSku.profit += lineProfit;
        skuMap.set(line.productId, existingSku);
        const category = prod?.category || "Uncategorized";
        const existingCat = catMap.get(category) || { category, units: 0, revenue: 0 };
        existingCat.units += line.quantity;
        existingCat.revenue += line.lineTotal;
        catMap.set(category, existingCat);
      }
    }
    const topSkus = Array.from(skuMap.values()).sort((a, b) => b.revenue - a.revenue).slice(0, 6);
    const categories = Array.from(catMap.values()).sort((a, b) => b.revenue - a.revenue);
    const maxCatRev = Math.max(1, ...categories.map((c) => c.revenue));
    return { topSkus, categories, maxCatRev };
  }, [windowedSales, productsMap]);
  const repairPipeline = useMemo(() => {
    return REPAIR_STAGE_LABELS.map((stage) => {
      const matches = windowedRepairs.filter((r) => r.status === stage.status);
      return {
        ...stage,
        count: matches.length,
        value: matches.reduce((sum, r) => sum + (r.finalCost || r.estimatedCost || 0), 0)
      };
    });
  }, [windowedRepairs]);
  const staffPerformance = useMemo(() => {
    const map = /* @__PURE__ */ new Map();
    for (const member of staffDirectory) {
      if (!member.active) continue;
      map.set(member.fullName.toLowerCase(), {
        name: member.fullName,
        role: member.role,
        salesCount: 0,
        salesVolume: 0,
        repairsCount: 0
      });
    }
    for (const s of windowedSales) {
      if (s.orderStatus === "cancelled") continue;
      const key = s.attendantName.trim().toLowerCase();
      const row = map.get(key) || {
        name: s.attendantName,
        role: "attendant",
        salesCount: 0,
        salesVolume: 0,
        repairsCount: 0
      };
      row.salesCount += 1;
      if (s.paymentStatus === "paid") {
        row.salesVolume += s.totalAmount;
      }
      map.set(key, row);
    }
    for (const r of windowedRepairs) {
      if (r.status === "cancelled" || !r.assignedTechnicianName || r.assignedTechnicianName === "Unassigned Queue") {
        continue;
      }
      const key = r.assignedTechnicianName.trim().toLowerCase();
      const row = map.get(key) || {
        name: r.assignedTechnicianName,
        role: "technician",
        salesCount: 0,
        salesVolume: 0,
        repairsCount: 0
      };
      row.repairsCount += 1;
      map.set(key, row);
    }
    return Array.from(map.values()).filter((r) => r.salesCount > 0 || r.repairsCount > 0 || r.role !== "owner").sort((a, b) => b.salesVolume + b.repairsCount * 500 - (a.salesVolume + a.repairsCount * 500)).slice(0, 6);
  }, [staffDirectory, windowedSales, windowedRepairs]);
  const urgentStockAlerts = useMemo(() => {
    return inventory.filter((item) => item.quantity <= item.reorderLevel).sort((a, b) => a.quantity - b.quantity);
  }, [inventory]);
  const auditOrders = useMemo(() => {
    return windowedSales.filter((s) => s.orderStatus === "cancelled" || s.paymentStatus === "unpaid").slice(0, 10);
  }, [windowedSales]);
  const handleExportCsv = () => {
    const header = [
      "Receipt",
      "Branch",
      "Attendant",
      "Customer",
      "Payment Method",
      "Payment Status",
      "Order Status",
      "Total (KES)",
      "Cancel Reason"
    ].map(csvCell);
    const rows = windowedSales.map(
      (s) => [
        s.receiptNumber,
        locationsMap[s.locationId]?.name || s.locationId,
        s.attendantName,
        s.customerName,
        s.paymentMethod.toUpperCase(),
        s.paymentStatus,
        s.orderStatus,
        s.totalAmount,
        s.cancelReason || ""
      ].map(csvCell)
    );
    const csv = [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `ndei-mobile-report-${branchFilter}-${timeRange}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };
  const activeDay = hoveredDayIndex !== null && dailySeries[hoveredDayIndex] ? dailySeries[hoveredDayIndex] : null;
  const totalPaymentVolume = Math.max(
    1,
    Object.values(summary.paymentChannels).reduce((a, b) => a + b, 0)
  );
  return <div className="space-y-6">
      {
    /* Executive Command Controls */
  }
      <div className="bg-white border border-neutral-200 rounded-xl px-4 sm:px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="font-display text-base font-semibold text-[#111315]">
            Executive Analytics &amp; Multi-Branch Oversight
          </h2>
          <p className="text-xs text-neutral-500 mt-0.5">
            {branchFilter === "all" ? `Consolidated oversight across ${locations.length} store locations` : `Scoped to ${locationsMap[branchFilter]?.name || branchFilter}`}
            {" \xB7 "}
            {summary.completedCount} active sales · {windowedRepairs.length} repair tickets
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-neutral-100 rounded-lg max-w-full">
            {[
    { id: "7d", label: "7 Days" },
    { id: "30d", label: "30 Days" },
    { id: "all", label: "All History" }
  ].map((opt) => <button
    key={opt.id}
    type="button"
    onClick={() => setTimeRange(opt.id)}
    className={`px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${timeRange === opt.id ? "bg-white text-[#111315] shadow-xs" : "text-neutral-600 hover:text-[#111315]"}`}
  >
                {opt.label}
              </button>)}
          </div>

          <button
    type="button"
    onClick={handleExportCsv}
    className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-2 text-xs font-medium text-[#111315] bg-white border border-neutral-300 rounded-lg hover:bg-neutral-50 whitespace-nowrap"
  >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {
    /* Primary Analytics Split: Daily Trajectory Chart + Financial Health & Payment Mix */
  }
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {
    /* Daily Revenue / Orders Chart */
  }
        <div className="lg:col-span-8 bg-white border border-neutral-200 rounded-xl p-5 flex flex-col justify-between gap-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#111315]">
                Daily Revenue Trajectory
              </h3>
              <p className="text-xs text-neutral-500 mt-0.5">
                {activeDay ? <span className="font-mono text-[#111315]">
                    {activeDay.label}: POS {formatKES(activeDay.posRevenue)} · Repairs{" "}
                    {formatKES(activeDay.repairRevenue)} · {activeDay.orders} orders
                  </span> : <span>
                    Hover over any day to inspect accessory POS vs. repair revenue
                  </span>}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1 p-1 bg-neutral-100 rounded-lg self-start max-w-full">
              <button
    type="button"
    onClick={() => setChartMetric("revenue")}
    className={`px-2.5 sm:px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${chartMetric === "revenue" ? "bg-white text-[#111315] shadow-xs" : "text-neutral-600 hover:text-[#111315]"}`}
  >
                Revenue (KES)
              </button>
              <button
    type="button"
    onClick={() => setChartMetric("orders")}
    className={`px-2.5 sm:px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${chartMetric === "orders" ? "bg-white text-[#111315] shadow-xs" : "text-neutral-600 hover:text-[#111315]"}`}
  >
                Order Count
              </button>
            </div>
          </div>

          {
    /* Crisp SVG Chart */
  }
          <div className="w-full overflow-x-auto">
            <svg
    viewBox="0 0 680 210"
    className="w-full h-52 min-w-[460px] select-none"
    role="img"
    aria-label="Daily sales and repairs revenue chart"
  >
              {[0.25, 0.5, 0.75, 1].map((ratio) => {
    const y = 175 - ratio * 145;
    const val = Math.round(maxChartValue * ratio);
    return <g key={ratio}>
                    <line
      x1="46"
      y1={y}
      x2="668"
      y2={y}
      stroke="#E5E5E5"
      strokeDasharray="3 3"
    />
                    <text
      x="40"
      y={y + 4}
      textAnchor="end"
      className="fill-neutral-400 text-[10px] font-mono"
    >
                      {chartMetric === "revenue" ? val >= 1e3 ? `${Math.round(val / 1e3)}k` : val : val}
                    </text>
                  </g>;
  })}

              <line x1="46" y1="175" x2="668" y2="175" stroke="#D4D4D4" />

              {dailySeries.map((bucket, idx) => {
    const slotW = (668 - 54) / dailySeries.length;
    const barW = Math.min(28, Math.max(12, slotW * 0.54));
    const x = 54 + idx * slotW + (slotW - barW) / 2;
    const isHovered = hoveredDayIndex === idx;
    if (chartMetric === "orders") {
      const h = Math.max(
        bucket.orders > 0 ? 4 : 0,
        bucket.orders / maxChartValue * 145
      );
      return <g
        key={bucket.dayKey}
        onMouseEnter={() => setHoveredDayIndex(idx)}
        onMouseLeave={() => setHoveredDayIndex(null)}
        className="cursor-pointer"
      >
                      <rect
        x={x - 4}
        y={20}
        width={barW + 8}
        height={155}
        fill={isHovered ? "#F5F5F4" : "transparent"}
        rx={4}
      />
                      <rect
        x={x}
        y={175 - h}
        width={barW}
        height={h}
        fill="#111315"
        rx={3}
      />
                      {(dailySeries.length <= 7 || idx % 2 === 0 || idx === dailySeries.length - 1) && <text
        x={x + barW / 2}
        y={194}
        textAnchor="middle"
        className="fill-neutral-500 text-[10px] font-mono"
      >
                          {bucket.label}
                        </text>}
                    </g>;
    }
    const totalDay = bucket.posRevenue + bucket.repairRevenue;
    const totalH = Math.max(
      totalDay > 0 ? 4 : 0,
      totalDay / maxChartValue * 145
    );
    const posH = totalDay > 0 ? bucket.posRevenue / totalDay * totalH : 0;
    const repH = totalH - posH;
    return <g
      key={bucket.dayKey}
      onMouseEnter={() => setHoveredDayIndex(idx)}
      onMouseLeave={() => setHoveredDayIndex(null)}
      className="cursor-pointer"
    >
                    <rect
      x={x - 4}
      y={20}
      width={barW + 8}
      height={155}
      fill={isHovered ? "#F5F5F4" : "transparent"}
      rx={4}
    />
                    {
      /* Accessory POS Revenue base */
    }
                    <rect
      x={x}
      y={175 - posH}
      width={barW}
      height={posH}
      fill="#0F766E"
      rx={repH > 0 ? 0 : 3}
    />
                    {
      /* Repair Revenue top */
    }
                    {repH > 0 && <rect
      x={x}
      y={175 - posH - repH}
      width={barW}
      height={repH}
      fill="#111315"
      rx={3}
    />}
                    {(dailySeries.length <= 7 || idx % 2 === 0 || idx === dailySeries.length - 1) && <text
      x={x + barW / 2}
      y={194}
      textAnchor="middle"
      className="fill-neutral-500 text-[10px] font-mono"
    >
                        {bucket.label}
                      </text>}
                  </g>;
  })}
            </svg>
          </div>

          {
    /* Financial Unit Economics Footer */
  }
          <div className="border-t border-neutral-100 pt-4 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
            <div>
              <p className="text-neutral-500">Est. Gross Margin</p>
              <p className="font-mono text-sm font-bold text-[#0F766E] tabular-nums mt-0.5">
                {summary.grossMarginPct}% · {formatKES(summary.estGrossProfit)}
              </p>
            </div>
            <div>
              <p className="text-neutral-500">Avg. Order Ticket</p>
              <p className="font-mono text-sm font-bold text-[#111315] tabular-nums mt-0.5">
                {formatKES(summary.avgOrderValue)}
              </p>
            </div>
            <div>
              <p className="text-neutral-500">Stock Retail Value</p>
              <p className="font-mono text-sm font-bold text-[#111315] tabular-nums mt-0.5">
                {formatKES(summary.inventoryRetailVal)}
              </p>
            </div>
            <div>
              <p className="text-neutral-500">Stock Cost Basis</p>
              <p className="font-mono text-sm font-bold text-neutral-600 tabular-nums mt-0.5">
                {formatKES(summary.inventoryCostVal)} ({summary.totalUnitsInStock} units)
              </p>
            </div>
          </div>
        </div>

        {
    /* Payment Mix & Cash Collection Oversight */
  }
        <div className="lg:col-span-4 bg-white border border-neutral-200 rounded-xl p-5 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-[#111315]">
                Payment Channels &amp; Collection
              </h3>
              <span className="font-mono text-xs font-semibold text-[#0F766E] tabular-nums">
                {summary.collectionRatePct}% collected
              </span>
            </div>

            {
    /* Proportional Stacked Mix Bar */
  }
            <div className="h-3 w-full bg-neutral-100 rounded-full overflow-hidden flex">
              {["mpesa", "cash", "card", "credit"].map((key) => {
    const val = summary.paymentChannels[key];
    const widthPct = val / totalPaymentVolume * 100;
    if (widthPct <= 0) return null;
    const colorClass = key === "mpesa" ? "bg-[#0F766E]" : key === "cash" ? "bg-[#111315]" : key === "card" ? "bg-neutral-500" : "bg-amber-600";
    return <div
      key={key}
      className={`${colorClass} h-full`}
      style={{ width: `${widthPct}%` }}
    />;
  })}
            </div>

            <div className="divide-y divide-neutral-100 text-xs">
              {[
    { key: "mpesa", label: "M-Pesa Mobile Money", swatch: "bg-[#0F766E]" },
    { key: "cash", label: "Counter Cash", swatch: "bg-[#111315]" },
    { key: "card", label: "Card / PDQ", swatch: "bg-neutral-500" },
    { key: "credit", label: "Unpaid Credit Invoices", swatch: "bg-amber-600" }
  ].map((ch) => {
    const val = summary.paymentChannels[ch.key];
    const pct = Math.round(val / totalPaymentVolume * 100);
    return <div key={ch.key} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`w-2.5 h-2.5 rounded-xs shrink-0 ${ch.swatch}`} />
                      <span className="text-neutral-700 truncate">{ch.label}</span>
                    </div>
                    <span className="font-mono font-semibold text-[#111315] tabular-nums shrink-0">
                      {formatKES(val)} · {pct}%
                    </span>
                  </div>;
  })}
            </div>
          </div>

          <div className="border-t border-neutral-100 pt-4 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-neutral-500">POS vs Workshop Split</span>
              <span className="font-mono text-[#111315] tabular-nums">
                {formatKES(summary.posRevenue)} / {formatKES(summary.repairRevenue)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-neutral-500">Cancelled Revenue Audit</span>
              <button
    type="button"
    onClick={() => onOpenOrdersTab("cancelled")}
    className="font-mono font-medium text-red-700 hover:underline tabular-nums"
  >
                {summary.cancelledCount} orders ({formatKES(summary.cancelledTotal)})
              </button>
            </div>
          </div>
        </div>
      </div>

      {
    /* Row 2: Multi-Branch Scorecard + Top SKUs / Category Revenue Mix */
  }
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {
    /* Multi-Location Comparison Table */
  }
        <div className="lg:col-span-7 bg-white border border-neutral-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-neutral-200 flex items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#111315]">
                Multi-Location Branch Oversight
              </h3>
              <p className="text-xs text-neutral-500 mt-0.5">
                Click any branch row to filter analytics &amp; stock to that location
              </p>
            </div>
            {branchFilter !== "all" && <button
    type="button"
    onClick={() => onChangeBranchFilter("all")}
    className="text-xs font-medium text-[#0F766E] hover:underline whitespace-nowrap"
  >
                Show All Branches
              </button>}
          </div>

          <div className="overflow-x-auto flex-1">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-neutral-200 text-[11px] font-semibold text-neutral-500 bg-neutral-50">
                  <th className="py-2.5 px-4">Branch Location</th>
                  <th className="py-2.5 px-4 text-right">Paid Revenue</th>
                  <th className="py-2.5 px-4">Share</th>
                  <th className="py-2.5 px-4 text-right">Unpaid Credit</th>
                  <th className="py-2.5 px-4 text-right">Repairs</th>
                  <th className="py-2.5 px-4 text-right">Stock Alerts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 text-xs">
                {branchComparison.map((row) => {
    const isSelected = branchFilter === row.location.id;
    return <tr
      key={row.location.id}
      onClick={() => onChangeBranchFilter(isSelected ? "all" : row.location.id)}
      className={`cursor-pointer transition-colors ${isSelected ? "bg-emerald-50/70" : "hover:bg-neutral-50"}`}
    >
                      <td className="py-3 px-4">
                        <p className="font-semibold text-[#111315]">
                          {row.location.name}
                          {isSelected && <span className="ml-2 text-[11px] font-medium text-[#0F766E]">
                              (Filtered)
                            </span>}
                        </p>
                        <p className="text-[11px] text-neutral-500">
                          {row.location.town} · {row.completedOrders} sales · {row.units} units
                        </p>
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold text-[#111315] tabular-nums">
                        {formatKES(row.revenue)}
                      </td>
                      <td className="py-3 px-4 min-w-[96px]">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-1.5 bg-neutral-100 rounded-full overflow-hidden">
                            <div
      className="h-full bg-[#0F766E]"
      style={{ width: `${row.sharePct}%` }}
    />
                          </div>
                          <span className="font-mono text-[11px] text-neutral-600 tabular-nums">
                            {row.sharePct}%
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-amber-700 tabular-nums">
                        {formatKES(row.unpaidAmt)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-neutral-700 tabular-nums">
                        {row.activeRepairs}
                      </td>
                      <td
      className={`py-3 px-4 text-right font-mono font-semibold tabular-nums ${row.lowStock > 0 ? "text-amber-700" : "text-[#0F766E]"}`}
    >
                        {row.lowStock}
                      </td>
                    </tr>;
  })}
              </tbody>
            </table>
          </div>
        </div>

        {
    /* Top Selling SKUs & Categories */
  }
        <div className="lg:col-span-5 bg-white border border-neutral-200 rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-display text-sm font-semibold text-[#111315]">
              Merchandise Velocity
            </h3>
            <div className="flex flex-wrap items-center gap-1 p-1 bg-neutral-100 rounded-lg max-w-full">
              <button
    type="button"
    onClick={() => setCatalogMode("skus")}
    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${catalogMode === "skus" ? "bg-white text-[#111315] shadow-xs" : "text-neutral-600 hover:text-[#111315]"}`}
  >
                Top SKUs
              </button>
              <button
    type="button"
    onClick={() => setCatalogMode("categories")}
    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${catalogMode === "categories" ? "bg-white text-[#111315] shadow-xs" : "text-neutral-600 hover:text-[#111315]"}`}
  >
                Categories
              </button>
            </div>
          </div>

          {catalogMode === "skus" ? <div className="divide-y divide-neutral-100 flex-1">
              {catalogBreakdown.topSkus.map((sku) => <div
    key={sku.productId}
    className="py-2.5 flex items-center justify-between gap-3 text-xs"
  >
                  <div className="min-w-0">
                    <p className="font-medium text-[#111315] truncate">{sku.name}</p>
                    <p className="text-[11px] font-mono text-neutral-500">
                      {sku.sku} · {sku.units} sold
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono font-semibold text-[#111315] tabular-nums">
                      {formatKES(sku.revenue)}
                    </p>
                    <p className="font-mono text-[11px] text-[#0F766E] tabular-nums">
                      +{formatKES(sku.profit)} margin
                    </p>
                  </div>
                </div>)}
              {catalogBreakdown.topSkus.length === 0 && <p className="text-xs text-neutral-500 py-10 text-center">
                  No paid product sales recorded in this period.
                </p>}
            </div> : <div className="space-y-3 flex-1">
              {catalogBreakdown.categories.map((cat) => {
    const pct = Math.round(cat.revenue / catalogBreakdown.maxCatRev * 100);
    return <div key={cat.category} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-neutral-700">{cat.category}</span>
                      <span className="font-mono font-semibold text-[#111315] tabular-nums">
                        {formatKES(cat.revenue)} · {cat.units} units
                      </span>
                    </div>
                    <div className="h-2 bg-neutral-100 rounded-full overflow-hidden">
                      <div
      className="h-full bg-[#0F766E] rounded-full"
      style={{ width: `${pct}%` }}
    />
                    </div>
                  </div>;
  })}
              {catalogBreakdown.categories.length === 0 && <p className="text-xs text-neutral-500 py-10 text-center">
                  No category revenue recorded in this period.
                </p>}
            </div>}
        </div>
      </div>

      {
    /* Row 3: Workshop Pipeline & Staff Accountability + Action Watchlist & Stock Ledger */
  }
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {
    /* Workshop Pipeline + Staff Accountability */
  }
        <div className="lg:col-span-6 bg-white border border-neutral-200 rounded-xl p-4 sm:p-5 space-y-5">
          <div className="flex flex-wrap items-start sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="font-display text-sm font-semibold text-[#111315]">
                Workshop Pipeline &amp; Staff Accountability
              </h3>
              <p className="text-xs text-neutral-500 mt-0.5">
                Live repair queue status and staff counter output
              </p>
            </div>
            <button
    type="button"
    onClick={onOpenRepairsTab}
    className="inline-flex items-center gap-1 text-xs font-medium text-[#0F766E] hover:underline whitespace-nowrap shrink-0"
  >
              Manage Repairs
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {
    /* 6-Stage Repair Pipeline Grid */
  }
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {repairPipeline.map((st) => <div
    key={st.status}
    className="border border-neutral-200 rounded-lg px-3 py-2.5 bg-neutral-50/50"
  >
                <p className="text-[11px] text-neutral-500 truncate">{st.label}</p>
                <div className="flex items-baseline justify-between gap-2 mt-1">
                  <span className="font-mono text-base font-bold text-[#111315] tabular-nums">
                    {st.count}
                  </span>
                  <span className="font-mono text-[11px] text-neutral-600 tabular-nums">
                    {formatKES(st.value)}
                  </span>
                </div>
              </div>)}
          </div>

          {
    /* Staff Performance Table */
  }
          <div className="border-t border-neutral-100 pt-4">
            <h4 className="text-xs font-semibold text-neutral-600 mb-2">
              Team Activity Breakdown
            </h4>
            <div className="divide-y divide-neutral-100">
              {staffPerformance.map((member) => <div
    key={`${member.name}-${member.role}`}
    className="py-2.5 flex items-center justify-between gap-3 text-xs"
  >
                  <div className="min-w-0">
                    <p className="font-medium text-[#111315] truncate">{member.name}</p>
                    <p className="text-[11px] text-neutral-500 capitalize">{member.role}</p>
                  </div>
                  <div className="text-right font-mono tabular-nums shrink-0">
                    <span className="font-semibold text-[#111315]">
                      {formatKES(member.salesVolume)}
                    </span>
                    <span className="text-[11px] text-neutral-500 block">
                      {member.salesCount} sales · {member.repairsCount} repairs
                    </span>
                  </div>
                </div>)}
              {staffPerformance.length === 0 && <p className="text-xs text-neutral-500 py-4 text-center">
                  Staff sales and repair activity will appear here once transactions are recorded.
                </p>}
            </div>
          </div>
        </div>

        {
    /* Oversight Watchlist & Audit Ledger */
  }
        <div className="lg:col-span-6 bg-white border border-neutral-200 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h3 className="font-display text-sm font-semibold text-[#111315]">
              Operational Watchlist &amp; Audit
            </h3>

            <div className="flex flex-wrap items-center gap-1 p-1 bg-neutral-100 rounded-lg self-start max-w-full">
              <button
    type="button"
    onClick={() => setOversightMode("alerts")}
    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${oversightMode === "alerts" ? "bg-white text-[#111315] shadow-xs" : "text-neutral-600 hover:text-[#111315]"}`}
  >
                Low Stock ({urgentStockAlerts.length})
              </button>
              <button
    type="button"
    onClick={() => setOversightMode("credit")}
    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${oversightMode === "credit" ? "bg-white text-[#111315] shadow-xs" : "text-neutral-600 hover:text-[#111315]"}`}
  >
                Credit &amp; Void ({auditOrders.length})
              </button>
              <button
    type="button"
    onClick={() => setOversightMode("movements")}
    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${oversightMode === "movements" ? "bg-white text-[#111315] shadow-xs" : "text-neutral-600 hover:text-[#111315]"}`}
  >
                Stock Ledger
              </button>
            </div>
          </div>

          {oversightMode === "alerts" && <div className="divide-y divide-neutral-100 max-h-80 overflow-y-auto">
              {urgentStockAlerts.map((item) => {
    const isOut = item.quantity === 0;
    return <div
      key={item.id}
      className="py-2.5 flex items-center justify-between gap-3 text-xs"
    >
                    <div className="min-w-0">
                      <p className="font-medium text-[#111315] truncate">{item.productName}</p>
                      <p className="text-[11px] text-neutral-500">
                        {locationsMap[item.locationId]?.town || item.locationId} · Reorder at{" "}
                        <span className="font-mono">{item.reorderLevel}</span>
                      </p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span
      className={`font-mono font-bold tabular-nums ${isOut ? "text-red-700" : "text-amber-700"}`}
    >
                        {item.quantity} left
                      </span>
                      <button
      type="button"
      onClick={() => onOpenRestock(item)}
      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-[#111315] bg-neutral-100 rounded-md hover:bg-neutral-200"
    >
                        <PackagePlus className="w-3 h-3" />
                        Restock
                      </button>
                    </div>
                  </div>;
  })}
              {urgentStockAlerts.length === 0 && <p className="text-xs text-neutral-500 py-10 text-center">
                  All products in this scope are comfortably above their reorder thresholds.
                </p>}
            </div>}

          {oversightMode === "credit" && <div className="space-y-3">
              <div className="divide-y divide-neutral-100 max-h-72 overflow-y-auto">
                {auditOrders.map((sale) => <div
    key={sale.id}
    className="py-2.5 flex items-center justify-between gap-3 text-xs"
  >
                    <div className="min-w-0">
                      <p className="font-medium text-[#111315] truncate">
                        <span className="font-mono">{sale.receiptNumber}</span> · {sale.customerName}
                      </p>
                      <p className="text-[11px] text-neutral-500 truncate">
                        {sale.orderStatus === "cancelled" ? `Cancelled: ${sale.cancelReason || "Order reversed"}` : `Unpaid credit \xB7 ${sale.attendantName}`}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <span
    className={`font-mono font-bold tabular-nums ${sale.orderStatus === "cancelled" ? "text-red-700" : "text-amber-700"}`}
  >
                        {formatKES(sale.totalAmount)}
                      </span>
                      <p className="text-[11px] text-neutral-500 capitalize">
                        {sale.orderStatus === "cancelled" ? "Reversed" : "Unpaid"}
                      </p>
                    </div>
                  </div>)}
                {auditOrders.length === 0 && <p className="text-xs text-neutral-500 py-10 text-center">
                    No unpaid credit invoices or cancelled orders in this scope.
                  </p>}
              </div>
              {auditOrders.length > 0 && <div className="border-t border-neutral-100 pt-3 flex justify-end">
                  <button
    type="button"
    onClick={() => onOpenOrdersTab("unpaid")}
    className="inline-flex items-center gap-1 text-xs font-medium text-[#0F766E] hover:underline"
  >
                    Review in Sales &amp; Cancellations
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>}
            </div>}

          {oversightMode === "movements" && <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
    htmlFor="analytics-mov-filter"
    className="text-[11px] font-medium text-neutral-500 shrink-0"
  >
                  Filter ledger:
                </label>
                <select
    id="analytics-mov-filter"
    value={movementTypeFilter}
    onChange={(e) => setMovementTypeFilter(e.target.value)}
    className="w-full sm:w-auto px-2.5 py-1.5 text-xs bg-white border border-neutral-300 rounded-lg"
  >
                  <option value="all">All Movements</option>
                  <option value="sale_deduction">POS Sale Deductions</option>
                  <option value="stock_in">Supplier Restocks</option>
                  <option value="repair_part_usage">Repair Parts Used</option>
                  <option value="sale_cancellation_restock">Cancelled Restocks</option>
                  <option value="transfer_in">Branch Transfers In</option>
                  <option value="transfer_out">Branch Transfers Out</option>
                </select>
              </div>
              <div className="divide-y divide-neutral-100 max-h-72 overflow-y-auto">
                {windowedMovements.slice(0, 20).map((mov) => <div
    key={mov.id}
    className="py-2.5 flex items-center justify-between gap-3 text-xs"
  >
                    <div className="min-w-0">
                      <p className="font-medium text-[#111315] truncate">{mov.productName}</p>
                      <p className="text-[11px] text-neutral-500 truncate">
                        {mov.type.replace(/_/g, " ")} · {mov.referenceId} · {mov.performedByName}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <span
    className={`font-mono font-bold tabular-nums ${mov.quantityDelta >= 0 ? "text-[#0F766E]" : "text-neutral-800"}`}
  >
                        {mov.quantityDelta >= 0 ? `+${mov.quantityDelta}` : mov.quantityDelta}
                      </span>
                      <p className="font-mono text-[10px] text-neutral-400 tabular-nums">
                        {mov.previousQty} → {mov.newQty}
                      </p>
                    </div>
                  </div>)}
                {windowedMovements.length === 0 && <p className="text-xs text-neutral-500 py-8 text-center">
                    No matching stock movements recorded in this window.
                  </p>}
              </div>
            </div>}
        </div>
      </div>
    </div>;
};
export {
  OwnerAnalyticsView
};
