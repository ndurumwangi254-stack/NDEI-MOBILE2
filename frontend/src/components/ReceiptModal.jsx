import { Printer, X } from "lucide-react";
import { formatKES } from "../lib/posService";
const ReceiptModal = ({
  sale,
  repair,
  location,
  onClose
}) => {
  if (!sale && !repair) return null;
  const formatTimestamp = (ts) => {
    if (!ts || typeof ts !== "object") return (/* @__PURE__ */ new Date()).toLocaleString("en-KE");
    const maybeTs = ts;
    if (typeof maybeTs.toDate === "function") {
      return maybeTs.toDate().toLocaleString("en-KE");
    }
    return (/* @__PURE__ */ new Date()).toLocaleString("en-KE");
  };
  return <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-neutral-200 rounded-xl max-w-md w-full overflow-hidden">
        <div className="px-5 py-3.5 border-b border-neutral-200 flex items-center justify-between bg-neutral-50">
          <span className="font-display text-sm font-semibold text-[#111315]">
            {sale ? `Receipt ${sale.receiptNumber}` : `Repair Ticket ${repair?.ticketNumber}`}
          </span>
          <div className="flex items-center gap-2">
            <button
    type="button"
    onClick={() => window.print()}
    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0F766E] rounded-md hover:bg-[#0D625B]"
  >
              <Printer className="w-3.5 h-3.5" />
              Print Receipt
            </button>
            <button
    type="button"
    onClick={onClose}
    className="p-1.5 rounded-md text-neutral-500 hover:bg-neutral-200 hover:text-[#111315]"
    aria-label="Close receipt"
  >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 bg-neutral-100 flex justify-center">
          <div
    id="printable-receipt"
    className="w-full max-w-[320px] bg-white border border-neutral-200 p-5 font-mono text-xs text-[#111315] space-y-3"
  >
            <div className="text-center border-b border-dashed border-neutral-300 pb-3">
              <p className="font-display text-sm font-bold tracking-tight uppercase">
                NDEI MOBILE ACCESSORIES
              </p>
              <p className="text-[11px] text-neutral-600 mt-0.5">
                {location?.name || "Karatina Town \u2014 Main Shop"}
              </p>
              <p className="text-[11px] text-neutral-600">
                {location?.address || "Commercial St, Karatina Town, Nyeri"}
              </p>
              <p className="text-[11px] text-neutral-600">
                Tel: {location?.phone || "+254 712 480 254"}
              </p>
            </div>

            {sale && <>
                <div className="space-y-1 border-b border-dashed border-neutral-300 pb-3 text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-neutral-500">Receipt:</span>
                    <span className="font-semibold">{sale.receiptNumber}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-neutral-500">Date:</span>
                    <span>{formatTimestamp(sale.createdAt)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-neutral-500">Attendant:</span>
                    <span>{sale.attendantName}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-neutral-500">Client:</span>
                    <span>
                      {sale.customerName}
                      {sale.customerPhone ? ` (${sale.customerPhone})` : ""}
                    </span>
                  </div>
                </div>

                {sale.orderStatus === "cancelled" && <div className="border border-red-400 bg-red-50 text-red-800 p-2 text-center font-semibold">
                    CANCELLED ORDER · {sale.cancelReason}
                  </div>}

                <div className="space-y-2 border-b border-dashed border-neutral-300 pb-3">
                  <div className="flex justify-between text-[11px] text-neutral-500 font-semibold">
                    <span>Item</span>
                    <span>Total</span>
                  </div>
                  {sale.items.map((item, idx) => <div key={idx} className="space-y-0.5">
                      <p className="text-[11px] font-medium leading-tight">{item.productName}</p>
                      <div className="flex justify-between text-[11px] text-neutral-600">
                        <span>
                          {item.quantity} × {formatKES(item.unitPrice)}
                        </span>
                        <span className="text-[#111315] font-medium">
                          {formatKES(item.lineTotal)}
                        </span>
                      </div>
                    </div>)}
                </div>

                <div className="space-y-1 text-[11px] border-b border-dashed border-neutral-300 pb-3">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span>{formatKES(sale.subtotal)}</span>
                  </div>
                  {sale.discount > 0 && <div className="flex justify-between text-neutral-600">
                      <span>Discount</span>
                      <span>-{formatKES(sale.discount)}</span>
                    </div>}
                  <div className="flex justify-between text-sm font-bold pt-1">
                    <span>TOTAL</span>
                    <span>{formatKES(sale.totalAmount)}</span>
                  </div>
                </div>

                <div className="space-y-1 text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-neutral-500">Payment Status:</span>
                    <span className="font-bold uppercase">
                      {sale.orderStatus === "cancelled" ? "CANCELLED" : sale.paymentStatus === "paid" ? `PAID (${sale.paymentMethod.toUpperCase()})` : "UNPAID / CREDIT"}
                    </span>
                  </div>
                  {sale.mpesaRef && <div className="flex justify-between">
                      <span className="text-neutral-500">M-Pesa Ref:</span>
                      <span>{sale.mpesaRef}</span>
                    </div>}
                  {sale.paymentMethod === "cash" && sale.paymentStatus === "paid" && typeof sale.amountReceived === "number" && sale.amountReceived > 0 && <>
                        <div className="flex justify-between">
                          <span className="text-neutral-500">Cash Received:</span>
                          <span className="font-medium">{formatKES(sale.amountReceived)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-neutral-500">Change Given:</span>
                          <span className="font-bold">{formatKES(sale.changeDue ?? 0)}</span>
                        </div>
                      </>}
                </div>
              </>}

            {repair && <>
                <div className="space-y-1 border-b border-dashed border-neutral-300 pb-3 text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-neutral-500">Job Ticket:</span>
                    <span className="font-semibold">{repair.ticketNumber}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-neutral-500">Checked In:</span>
                    <span>{formatTimestamp(repair.createdAt)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-neutral-500">Customer:</span>
                    <span>{repair.customerName}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-neutral-500">Phone:</span>
                    <span>{repair.customerPhone}</span>
                  </div>
                </div>

                <div className="space-y-1.5 border-b border-dashed border-neutral-300 pb-3 text-[11px]">
                  <p className="font-semibold">
                    Device: {repair.deviceBrand} {repair.deviceModel}
                  </p>
                  {repair.imeiOrSerial && <p className="text-neutral-600">IMEI/SN: {repair.imeiOrSerial}</p>}
                  <p className="text-neutral-700">Issue: {repair.issueDescription}</p>
                  {repair.diagnosisNotes && <p className="text-neutral-700">Notes: {repair.diagnosisNotes}</p>}
                  <p className="text-neutral-600">
                    Technician: {repair.assignedTechnicianName || "Pending Assignment"}
                  </p>
                  <p className="font-semibold uppercase">
                    Status: {repair.status.replace(/_/g, " ")}
                  </p>
                </div>

                <div className="space-y-1 text-[11px]">
                  <div className="flex justify-between">
                    <span>Estimated Cost:</span>
                    <span>{formatKES(repair.estimatedCost)}</span>
                  </div>
                  <div className="flex justify-between text-sm font-bold">
                    <span>Total Charge:</span>
                    <span>{formatKES(repair.finalCost)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Payment:</span>
                    <span className="uppercase font-semibold">
                      {repair.paymentStatus === "paid" ? `PAID (${repair.paymentMethod.toUpperCase()})` : repair.paymentStatus}
                    </span>
                  </div>
                  {repair.mpesaRef && <div className="flex justify-between">
                      <span className="text-neutral-500">M-Pesa Ref:</span>
                      <span>{repair.mpesaRef}</span>
                    </div>}
                  {repair.paymentMethod === "cash" && repair.paymentStatus === "paid" && typeof repair.amountReceived === "number" && repair.amountReceived > 0 && <>
                        <div className="flex justify-between">
                          <span className="text-neutral-500">Cash Received:</span>
                          <span className="font-medium">{formatKES(repair.amountReceived)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-neutral-500">Change Given:</span>
                          <span className="font-bold">{formatKES(repair.changeDue ?? 0)}</span>
                        </div>
                      </>}
                </div>
              </>}

            <div className="text-center pt-3 border-t border-dashed border-neutral-300 text-[10px] text-neutral-500 space-y-0.5">
              <p>Thank you for choosing Ndei Mobile Accessories.</p>
              <p>Goods once sold are subject to 7-day warranty check.</p>
              <p>Keep this receipt for warranty & device collection.</p>
            </div>
          </div>
        </div>
      </div>
    </div>;
};
export {
  ReceiptModal
};
