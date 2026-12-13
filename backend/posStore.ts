import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const STORE_DIR = path.resolve(__dirname, '..', '.data');
const STORE_FILE = path.resolve(STORE_DIR, 'pos-store.json');

export type StaffRole = 'owner' | 'attendant' | 'technician';
export type PayMethod = 'cash' | 'mpesa' | 'card' | 'credit';
export type PayStatus = 'paid' | 'unpaid';
export type RepairStatusVal =
  | 'received'
  | 'diagnosing'
  | 'awaiting_parts'
  | 'in_repair'
  | 'ready_for_pickup'
  | 'completed'
  | 'cancelled';

export interface SerializedTimestamp {
  seconds: number;
  nanoseconds: number;
}

export interface StoreLocationRecord {
  id: string;
  name: string;
  town: string;
  address: string;
  phone: string;
  hours: string;
  isPrimary: boolean;
  active: boolean;
  createdAt?: SerializedTimestamp;
  updatedAt?: SerializedTimestamp;
}

export interface StaffDirectoryRecord {
  email: string;
  username?: string;
  authMethod?: 'password' | 'terminal_password' | 'google';
  uid?: string;
  passwordHash?: string;
  fullName: string;
  role: StaffRole;
  locationId: string;
  specialty?: string;
  active: boolean;
  createdAt?: SerializedTimestamp;
  updatedAt?: SerializedTimestamp;
}

export interface StaffRosterRecord {
  uid: string;
  displayName: string;
  role: StaffRole;
  locationId: string;
  specialty?: string;
  active: boolean;
  createdAt?: SerializedTimestamp;
  updatedAt?: SerializedTimestamp;
}

export interface ProductRecord {
  id: string;
  sku: string;
  barcode: string;
  name: string;
  category: string;
  brand: string;
  costPrice: number;
  sellingPrice: number;
  reorderLevel: number;
  unit: string;
  imageKey?: string;
  photoUrl?: string;
  active: boolean;
  createdAt?: SerializedTimestamp;
  updatedAt?: SerializedTimestamp;
}

export interface InventoryRecord {
  id: string;
  locationId: string;
  productId: string;
  productName: string;
  sku: string;
  barcode: string;
  category: string;
  sellingPrice: number;
  quantity: number;
  reorderLevel: number;
  photoUrl?: string;
  updatedByUid: string;
  updatedAt?: SerializedTimestamp;
}

export interface StockMovementRecord {
  id: string;
  locationId: string;
  productId: string;
  productName: string;
  type: string;
  quantityDelta: number;
  previousQty: number;
  newQty: number;
  referenceId: string;
  note?: string;
  performedByUid: string;
  performedByName: string;
  createdAt?: SerializedTimestamp;
}

export interface SaleLineItemRecord {
  productId: string;
  inventoryId: string;
  sku: string;
  barcode: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  costPrice?: number;
}

export interface SaleOrderRecord {
  id: string;
  receiptNumber: string;
  locationId: string;
  attendantUid: string;
  attendantName: string;
  customerName: string;
  customerPhone: string;
  items: SaleLineItemRecord[];
  subtotal: number;
  discount: number;
  totalAmount: number;
  paymentMethod: PayMethod;
  mpesaRef?: string;
  amountReceived?: number;
  changeDue?: number;
  paymentStatus: PayStatus;
  orderStatus: 'completed' | 'cancelled';
  settledByUid?: string;
  settledByName?: string;
  paidAt?: SerializedTimestamp | null;
  cancelledByUid?: string;
  cancelledByName?: string;
  cancelReason?: string;
  cancelledAt?: SerializedTimestamp | null;
  createdAt?: SerializedTimestamp;
  updatedAt?: SerializedTimestamp;
}

export interface RepairPartUsageRecord {
  productId: string;
  inventoryId: string;
  productName: string;
  quantity: number;
  unitCost: number;
}

export interface RepairTicketRecord {
  id: string;
  ticketNumber: string;
  locationId: string;
  customerName: string;
  customerPhone: string;
  deviceBrand: string;
  deviceModel: string;
  imeiOrSerial?: string;
  issueDescription: string;
  status: RepairStatusVal;
  assignedTechnicianUid: string;
  assignedTechnicianName: string;
  createdByUid: string;
  diagnosisNotes?: string;
  partsUsed: RepairPartUsageRecord[];
  estimatedCost: number;
  finalCost: number;
  paymentStatus: PayStatus;
  paymentMethod: PayMethod;
  mpesaRef?: string;
  amountReceived?: number;
  changeDue?: number;
  createdAt?: SerializedTimestamp;
  updatedAt?: SerializedTimestamp;
}

export type PendingSyncOp =
  | {
      syncId: string;
      kind: 'dispense_sale';
      sale: SaleOrderRecord;
      inventoryUpdates: Array<{ inventoryId: string; quantity: number; updatedByUid: string; locationId: string; productId: string }>;
      movements: StockMovementRecord[];
    }
  | {
      syncId: string;
      kind: 'settle_sale';
      saleId: string;
      paymentMethod: PayMethod;
      mpesaRef: string;
      amountReceived: number;
      changeDue: number;
      settledByUid: string;
      settledByName: string;
    }
  | {
      syncId: string;
      kind: 'cancel_sale';
      saleId: string;
      cancelReason: string;
      cancelledByUid: string;
      cancelledByName: string;
      inventoryUpdates: Array<{ inventoryId: string; quantity: number; updatedByUid: string; locationId: string; productId: string }>;
      movements: StockMovementRecord[];
    }
  | {
      syncId: string;
      kind: 'create_repair';
      repair: RepairTicketRecord;
    }
  | {
      syncId: string;
      kind: 'update_repair';
      repairId: string;
      updates: Record<string, unknown>;
    }
  | {
      syncId: string;
      kind: 'consume_repair_part';
      repairId: string;
      partsUsed: RepairPartUsageRecord[];
      finalCost: number;
      inventoryId: string;
      quantity: number;
      updatedByUid: string;
      movement: StockMovementRecord;
    };

export type MpesaTxStatus = 'pending' | 'paid' | 'failed' | 'cancelled';

export interface MpesaTransactionRecord {
  id: string;
  checkoutRequestId: string;
  merchantRequestId: string;
  callbackToken: string;
  phone: string;
  amount: number;
  accountReference: string;
  transactionDesc: string;
  contextType: 'sale' | 'credit_settle' | 'repair_settle';
  referenceId?: string;
  initiatedByUid: string;
  initiatedByName: string;
  status: MpesaTxStatus;
  resultCode?: number;
  resultDesc?: string;
  mpesaReceiptNumber?: string;
  transactionDate?: string;
  createdAt: number;
  updatedAt: number;
}

export interface PosStoreState {
  syncedAt: number;
  locations: StoreLocationRecord[];
  products: ProductRecord[];
  inventory: InventoryRecord[];
  sales: SaleOrderRecord[];
  repairs: RepairTicketRecord[];
  movements: StockMovementRecord[];
  staffRoster: StaffRosterRecord[];
  staffDirectory: StaffDirectoryRecord[];
  pendingSync: PendingSyncOp[];
  mpesaTransactions: MpesaTransactionRecord[];
}

export function nowTs(): SerializedTimestamp {
  const ms = Date.now();
  return {
    seconds: Math.floor(ms / 1000),
    nanoseconds: (ms % 1000) * 1_000_000,
  };
}

export function makeServerId(prefix: string): string {
  const rand = crypto.randomBytes(4).toString('hex');
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_\-]/g, '');
}

function defaultState(): PosStoreState {
  return {
    syncedAt: 0,
    locations: [],
    products: [],
    inventory: [],
    sales: [],
    repairs: [],
    movements: [],
    staffRoster: [],
    staffDirectory: [],
    pendingSync: [],
    mpesaTransactions: [],
  };
}

let storeState: PosStoreState = loadStoreFromDisk();

function loadStoreFromDisk(): PosStoreState {
  try {
    if (!fs.existsSync(STORE_FILE)) {
      return defaultState();
    }
    const raw = fs.readFileSync(STORE_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PosStoreState>;
    return {
      syncedAt: typeof parsed.syncedAt === 'number' ? parsed.syncedAt : 0,
      locations: Array.isArray(parsed.locations) ? parsed.locations : [],
      products: Array.isArray(parsed.products) ? parsed.products : [],
      inventory: Array.isArray(parsed.inventory) ? parsed.inventory : [],
      sales: Array.isArray(parsed.sales) ? parsed.sales : [],
      repairs: Array.isArray(parsed.repairs) ? parsed.repairs : [],
      movements: Array.isArray(parsed.movements) ? parsed.movements : [],
      staffRoster: Array.isArray(parsed.staffRoster) ? parsed.staffRoster : [],
      staffDirectory: Array.isArray(parsed.staffDirectory) ? parsed.staffDirectory : [],
      pendingSync: Array.isArray(parsed.pendingSync) ? parsed.pendingSync : [],
      mpesaTransactions: Array.isArray(parsed.mpesaTransactions) ? parsed.mpesaTransactions : [],
    };
  } catch {
    return defaultState();
  }
}

function saveStoreToDisk(): void {
  try {
    if (!fs.existsSync(STORE_DIR)) {
      fs.mkdirSync(STORE_DIR, { recursive: true });
    }
    const tmpFile = path.resolve(STORE_DIR, 'pos-store.tmp.json');
    fs.writeFileSync(tmpFile, JSON.stringify(storeState), 'utf-8');
    fs.renameSync(tmpFile, STORE_FILE);
  } catch (err) {
    console.error('Failed to persist POS store:', err);
  }
}

export function getStoreState(): PosStoreState {
  return storeState;
}

export function findStaffDirectoryMember(loginIdentifier: string): StaffDirectoryRecord | undefined {
  const clean = loginIdentifier.trim().toLowerCase();
  if (!clean) return undefined;
  const emailCandidate = clean.includes('@') ? clean : `${clean}@staff.ndeimobile.local`;
  return storeState.staffDirectory.find(
    (m) =>
      m.email.toLowerCase() === emailCandidate ||
      (m.username && m.username.toLowerCase() === clean)
  );
}

export function applyOwnerSnapshot(snapshot: Partial<PosStoreState>): void {
  if (Array.isArray(snapshot.staffDirectory)) {
    storeState.staffDirectory = snapshot.staffDirectory;
  }
  if (Array.isArray(snapshot.staffRoster)) {
    storeState.staffRoster = snapshot.staffRoster;
  }
  if (Array.isArray(snapshot.locations)) {
    storeState.locations = snapshot.locations;
  }
  if (Array.isArray(snapshot.products)) {
    storeState.products = snapshot.products;
  }
  // Only overwrite live operational tables when there are no un-reconciled staff mutations waiting
  if (storeState.pendingSync.length === 0) {
    if (Array.isArray(snapshot.inventory)) {
      storeState.inventory = snapshot.inventory;
    }
    if (Array.isArray(snapshot.sales)) {
      storeState.sales = snapshot.sales;
    }
    if (Array.isArray(snapshot.repairs)) {
      storeState.repairs = snapshot.repairs;
    }
    if (Array.isArray(snapshot.movements)) {
      storeState.movements = snapshot.movements;
    }
  }
  storeState.syncedAt = Date.now();
  saveStoreToDisk();
}

export function upsertStaffInStore(params: {
  action: 'upsert' | 'toggle_active' | 'update_password' | 'remove';
  directoryEntry?: StaffDirectoryRecord;
  rosterMember?: StaffRosterRecord;
  email?: string;
  active?: boolean;
  passwordHash?: string;
}): void {
  if (params.action === 'remove' && params.email) {
    const emailLower = params.email.trim().toLowerCase();
    const existing = storeState.staffDirectory.find((m) => m.email.toLowerCase() === emailLower);
    storeState.staffDirectory = storeState.staffDirectory.filter(
      (m) => m.email.toLowerCase() !== emailLower
    );
    if (existing?.uid) {
      storeState.staffRoster = storeState.staffRoster.filter((r) => r.uid !== existing.uid);
    }
    saveStoreToDisk();
    return;
  }

  if (params.action === 'toggle_active' && params.email && typeof params.active === 'boolean') {
    const emailLower = params.email.trim().toLowerCase();
    storeState.staffDirectory = storeState.staffDirectory.map((m) =>
      m.email.toLowerCase() === emailLower ? { ...m, active: params.active!, updatedAt: nowTs() } : m
    );
    const matched = storeState.staffDirectory.find((m) => m.email.toLowerCase() === emailLower);
    if (matched?.uid) {
      storeState.staffRoster = storeState.staffRoster.map((r) =>
        r.uid === matched.uid ? { ...r, active: params.active!, updatedAt: nowTs() } : r
      );
    }
    saveStoreToDisk();
    return;
  }

  if (params.action === 'update_password' && params.email && params.passwordHash) {
    const emailLower = params.email.trim().toLowerCase();
    storeState.staffDirectory = storeState.staffDirectory.map((m) =>
      m.email.toLowerCase() === emailLower
        ? {
            ...m,
            authMethod: 'terminal_password',
            passwordHash: params.passwordHash,
            updatedAt: nowTs(),
          }
        : m
    );
    saveStoreToDisk();
    return;
  }

  if (params.directoryEntry) {
    const emailLower = params.directoryEntry.email.trim().toLowerCase();
    const idx = storeState.staffDirectory.findIndex((m) => m.email.toLowerCase() === emailLower);
    if (idx >= 0) {
      storeState.staffDirectory[idx] = {
        ...storeState.staffDirectory[idx],
        ...params.directoryEntry,
      };
    } else {
      storeState.staffDirectory.push(params.directoryEntry);
    }
  }

  if (params.rosterMember) {
    const rIdx = storeState.staffRoster.findIndex((r) => r.uid === params.rosterMember!.uid);
    if (rIdx >= 0) {
      storeState.staffRoster[rIdx] = {
        ...storeState.staffRoster[rIdx],
        ...params.rosterMember,
      };
    } else {
      storeState.staffRoster.push(params.rosterMember);
    }
  }

  storeState.syncedAt = Math.max(storeState.syncedAt, Date.now());
  saveStoreToDisk();
}

export function acknowledgePendingSync(syncIds: string[]): void {
  const idSet = new Set(syncIds);
  storeState.pendingSync = storeState.pendingSync.filter((op) => !idSet.has(op.syncId));
  saveStoreToDisk();
}

export function createSaleInStore(params: {
  locationId: string;
  attendantUid: string;
  attendantName: string;
  customerName: string;
  customerPhone: string;
  items: SaleLineItemRecord[];
  discount: number;
  paymentMethod: PayMethod;
  mpesaRef?: string;
  amountReceived?: number;
  changeDue?: number;
  paymentStatus: PayStatus;
}): SaleOrderRecord {
  const locExists = storeState.locations.some((l) => l.id === params.locationId);
  if (!locExists) {
    throw new Error('Selected branch location not found.');
  }
  if (!Array.isArray(params.items) || params.items.length === 0 || params.items.length > 50) {
    throw new Error('Order must contain between 1 and 50 items.');
  }

  const invById = new Map(storeState.inventory.map((i) => [i.id, i]));
  const aggregatedReq = new Map<string, { qty: number; productName: string }>();

  for (const line of params.items) {
    if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
      throw new Error(`Invalid quantity for ${line.productName}.`);
    }
    const prev = aggregatedReq.get(line.inventoryId);
    aggregatedReq.set(line.inventoryId, {
      qty: (prev?.qty || 0) + line.quantity,
      productName: line.productName,
    });
  }

  for (const [invId, req] of aggregatedReq.entries()) {
    const inv = invById.get(invId);
    if (!inv) {
      throw new Error(`Inventory item missing for ${req.productName}.`);
    }
    if (inv.quantity < req.qty) {
      throw new Error(
        `Insufficient stock for ${req.productName}. Available: ${inv.quantity}, Requested: ${req.qty}.`
      );
    }
  }

  const ts = nowTs();
  const saleId = makeServerId('sale');
  const receiptNum = `NMA-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
  const subtotal = params.items.reduce((sum, i) => sum + i.lineTotal, 0);
  const cleanDiscount = Math.max(0, Math.min(subtotal, Number(params.discount) || 0));
  const totalAmount = Math.max(0, subtotal - cleanDiscount);

  const inventoryUpdates: Array<{
    inventoryId: string;
    quantity: number;
    updatedByUid: string;
    locationId: string;
    productId: string;
  }> = [];
  const newMovements: StockMovementRecord[] = [];

  for (const line of params.items) {
    const inv = invById.get(line.inventoryId)!;
    const prevQty = inv.quantity;
    const newQty = prevQty - line.quantity;
    inv.quantity = newQty;
    inv.updatedByUid = params.attendantUid;
    inv.updatedAt = ts;

    inventoryUpdates.push({
      inventoryId: line.inventoryId,
      quantity: newQty,
      updatedByUid: params.attendantUid,
      locationId: params.locationId,
      productId: line.productId,
    });

    const mov: StockMovementRecord = {
      id: makeServerId('mov'),
      locationId: params.locationId,
      productId: line.productId,
      productName: line.productName,
      type: 'sale_deduction',
      quantityDelta: -line.quantity,
      previousQty: prevQty,
      newQty,
      referenceId: receiptNum,
      note:
        params.paymentStatus === 'unpaid'
          ? `Credit sale to ${params.customerName}`
          : `POS sale (${params.paymentMethod.toUpperCase()})`,
      performedByUid: params.attendantUid,
      performedByName: params.attendantName,
      createdAt: ts,
    };
    newMovements.push(mov);
  }

  const sale: SaleOrderRecord = {
    id: saleId,
    receiptNumber: receiptNum,
    locationId: params.locationId,
    attendantUid: params.attendantUid,
    attendantName: params.attendantName,
    customerName: (params.customerName.trim() || 'Walk-in Customer').slice(0, 100),
    customerPhone: params.customerPhone.trim().slice(0, 30),
    items: params.items,
    subtotal,
    discount: cleanDiscount,
    totalAmount,
    paymentMethod: params.paymentMethod,
    mpesaRef: (params.mpesaRef || '').trim().slice(0, 40),
    amountReceived:
      params.paymentMethod === 'cash' ? Math.max(0, Number(params.amountReceived ?? totalAmount)) : 0,
    changeDue:
      params.paymentMethod === 'cash' ? Math.max(0, Number(params.changeDue ?? 0)) : 0,
    paymentStatus: params.paymentStatus,
    orderStatus: 'completed',
    ...(params.paymentStatus === 'paid'
      ? {
          settledByUid: params.attendantUid,
          settledByName: params.attendantName,
          paidAt: ts,
        }
      : { paidAt: null }),
    createdAt: ts,
    updatedAt: ts,
  };

  storeState.sales = [sale, ...storeState.sales];
  storeState.movements = [...newMovements, ...storeState.movements];
  storeState.pendingSync.push({
    syncId: makeServerId('sync'),
    kind: 'dispense_sale',
    sale,
    inventoryUpdates,
    movements: newMovements,
  });
  saveStoreToDisk();

  return sale;
}

export function settleSaleInStore(params: {
  saleId: string;
  paymentMethod: PayMethod;
  mpesaRef?: string;
  amountReceived?: number;
  changeDue?: number;
  settledByUid: string;
  settledByName: string;
}): void {
  const sale = storeState.sales.find((s) => s.id === params.saleId);
  if (!sale) throw new Error('Sale order not found.');
  if (sale.orderStatus === 'cancelled') throw new Error('Cannot settle a cancelled order.');
  if (sale.paymentStatus === 'paid') throw new Error('Order is already paid.');

  const ts = nowTs();
  sale.paymentStatus = 'paid';
  sale.paymentMethod = params.paymentMethod;
  sale.mpesaRef = (params.mpesaRef || '').trim().slice(0, 40);
  sale.amountReceived =
    params.paymentMethod === 'cash' ? Math.max(0, Number(params.amountReceived ?? 0)) : 0;
  sale.changeDue =
    params.paymentMethod === 'cash' ? Math.max(0, Number(params.changeDue ?? 0)) : 0;
  sale.settledByUid = params.settledByUid;
  sale.settledByName = params.settledByName;
  sale.paidAt = ts;
  sale.updatedAt = ts;

  storeState.pendingSync.push({
    syncId: makeServerId('sync'),
    kind: 'settle_sale',
    saleId: sale.id,
    paymentMethod: sale.paymentMethod,
    mpesaRef: sale.mpesaRef,
    amountReceived: sale.amountReceived,
    changeDue: sale.changeDue,
    settledByUid: params.settledByUid,
    settledByName: params.settledByName,
  });
  saveStoreToDisk();
}

export function cancelSaleInStore(params: {
  saleId: string;
  cancelReason: string;
  cancelledByUid: string;
  cancelledByName: string;
}): void {
  const reason = params.cancelReason.trim();
  if (reason.length < 3) {
    throw new Error('Please provide a clear cancellation reason (at least 3 characters).');
  }
  const sale = storeState.sales.find((s) => s.id === params.saleId);
  if (!sale) throw new Error('Sale order does not exist.');
  if (sale.orderStatus === 'cancelled') throw new Error('This order has already been cancelled.');

  const ts = nowTs();
  const invById = new Map(storeState.inventory.map((i) => [i.id, i]));
  const inventoryUpdates: Array<{
    inventoryId: string;
    quantity: number;
    updatedByUid: string;
    locationId: string;
    productId: string;
  }> = [];
  const newMovements: StockMovementRecord[] = [];

  for (const line of sale.items) {
    const inv = invById.get(line.inventoryId);
    if (!inv) continue;
    const prevQty = inv.quantity;
    const restoredQty = prevQty + line.quantity;
    inv.quantity = restoredQty;
    inv.updatedByUid = params.cancelledByUid;
    inv.updatedAt = ts;

    inventoryUpdates.push({
      inventoryId: line.inventoryId,
      quantity: restoredQty,
      updatedByUid: params.cancelledByUid,
      locationId: sale.locationId,
      productId: line.productId,
    });

    newMovements.push({
      id: makeServerId('mov'),
      locationId: sale.locationId,
      productId: line.productId,
      productName: line.productName,
      type: 'sale_cancellation_restock',
      quantityDelta: line.quantity,
      previousQty: prevQty,
      newQty: restoredQty,
      referenceId: sale.receiptNumber,
      note: `Cancelled sale restock: ${reason.slice(0, 160)}`,
      performedByUid: params.cancelledByUid,
      performedByName: params.cancelledByName,
      createdAt: ts,
    });
  }

  sale.orderStatus = 'cancelled';
  sale.cancelledByUid = params.cancelledByUid;
  sale.cancelledByName = params.cancelledByName;
  sale.cancelReason = reason.slice(0, 240);
  sale.cancelledAt = ts;
  sale.updatedAt = ts;

  storeState.movements = [...newMovements, ...storeState.movements];
  storeState.pendingSync.push({
    syncId: makeServerId('sync'),
    kind: 'cancel_sale',
    saleId: sale.id,
    cancelReason: sale.cancelReason,
    cancelledByUid: params.cancelledByUid,
    cancelledByName: params.cancelledByName,
    inventoryUpdates,
    movements: newMovements,
  });
  saveStoreToDisk();
}

export function createRepairInStore(params: {
  locationId: string;
  customerName: string;
  customerPhone: string;
  deviceBrand: string;
  deviceModel: string;
  imeiOrSerial: string;
  issueDescription: string;
  estimatedCost: number;
  assignedTechnicianUid: string;
  assignedTechnicianName: string;
  createdByUid: string;
}): RepairTicketRecord {
  const locExists = storeState.locations.some((l) => l.id === params.locationId);
  if (!locExists) throw new Error('Selected branch location not found.');

  const ts = nowTs();
  const repair: RepairTicketRecord = {
    id: makeServerId('rep'),
    ticketNumber: `REP-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`,
    locationId: params.locationId,
    customerName: params.customerName.trim().slice(0, 100),
    customerPhone: params.customerPhone.trim().slice(0, 30),
    deviceBrand: params.deviceBrand.trim().slice(0, 60),
    deviceModel: params.deviceModel.trim().slice(0, 80),
    imeiOrSerial: params.imeiOrSerial.trim().slice(0, 64),
    issueDescription: params.issueDescription.trim().slice(0, 400),
    status: 'received',
    assignedTechnicianUid: params.assignedTechnicianUid,
    assignedTechnicianName: params.assignedTechnicianName || 'Unassigned',
    createdByUid: params.createdByUid,
    diagnosisNotes: '',
    partsUsed: [],
    estimatedCost: Math.max(0, Number(params.estimatedCost) || 0),
    finalCost: Math.max(0, Number(params.estimatedCost) || 0),
    paymentStatus: 'unpaid',
    paymentMethod: 'credit',
    mpesaRef: '',
    createdAt: ts,
    updatedAt: ts,
  };

  storeState.repairs = [repair, ...storeState.repairs];
  storeState.pendingSync.push({
    syncId: makeServerId('sync'),
    kind: 'create_repair',
    repair,
  });
  saveStoreToDisk();

  return repair;
}

const TECHNICIAN_REPAIR_FIELDS = new Set([
  'status',
  'diagnosisNotes',
  'estimatedCost',
  'finalCost',
  'assignedTechnicianUid',
  'assignedTechnicianName',
]);

const ATTENDANT_REPAIR_FIELDS = new Set([
  'paymentStatus',
  'paymentMethod',
  'mpesaRef',
  'amountReceived',
  'changeDue',
  'status',
  'finalCost',
]);

export function updateRepairInStore(params: {
  repairId: string;
  actorUid: string;
  actorRole: StaffRole;
  updates: Record<string, unknown>;
}): void {
  const repair = storeState.repairs.find((r) => r.id === params.repairId);
  if (!repair) throw new Error('Repair ticket not found.');
  if (params.actorRole !== 'owner' && repair.status === 'cancelled') {
    throw new Error('Cancelled repair tickets cannot be edited.');
  }

  const cleanUpdates: Record<string, unknown> = {};
  const allowedSet =
    params.actorRole === 'owner'
      ? null
      : params.actorRole === 'technician'
      ? TECHNICIAN_REPAIR_FIELDS
      : ATTENDANT_REPAIR_FIELDS;

  if (params.actorRole === 'technician') {
    if (
      repair.assignedTechnicianUid !== '' &&
      repair.assignedTechnicianUid !== params.actorUid
    ) {
      throw new Error('You can only update repair tickets assigned to you or unassigned tickets.');
    }
  }

  for (const [key, value] of Object.entries(params.updates)) {
    if (allowedSet && !allowedSet.has(key)) {
      throw new Error(`Role "${params.actorRole}" cannot update field "${key}".`);
    }
    cleanUpdates[key] = value;
  }

  if (params.actorRole === 'technician' && !cleanUpdates.assignedTechnicianUid) {
    cleanUpdates.assignedTechnicianUid = params.actorUid;
  }

  Object.assign(repair, cleanUpdates, { updatedAt: nowTs() });
  storeState.pendingSync.push({
    syncId: makeServerId('sync'),
    kind: 'update_repair',
    repairId: repair.id,
    updates: cleanUpdates,
  });
  saveStoreToDisk();
}

export function consumeRepairPartInStore(params: {
  repairId: string;
  inventoryId: string;
  quantity: number;
  staffUid: string;
  staffName: string;
  staffRole: StaffRole;
}): void {
  const qty = Math.floor(params.quantity);
  if (qty <= 0) throw new Error('Quantity must be greater than zero.');

  const repair = storeState.repairs.find((r) => r.id === params.repairId);
  const inv = storeState.inventory.find((i) => i.id === params.inventoryId);
  if (!repair || !inv) throw new Error('Repair ticket or inventory item not found.');

  if (
    params.staffRole === 'technician' &&
    repair.assignedTechnicianUid !== '' &&
    repair.assignedTechnicianUid !== params.staffUid
  ) {
    throw new Error('This repair ticket is assigned to another technician.');
  }

  if (inv.quantity < qty) {
    throw new Error(`Insufficient spare part stock (${inv.quantity} available).`);
  }

  const ts = nowTs();
  const prevQty = inv.quantity;
  const newQty = prevQty - qty;
  inv.quantity = newQty;
  inv.updatedByUid = params.staffUid;
  inv.updatedAt = ts;

  const newPart: RepairPartUsageRecord = {
    productId: inv.productId,
    inventoryId: inv.id,
    productName: inv.productName,
    quantity: qty,
    unitCost: inv.sellingPrice,
  };
  repair.partsUsed = [...(repair.partsUsed || []), newPart].slice(0, 20);
  repair.finalCost = (repair.finalCost || 0) + inv.sellingPrice * qty;
  if (!repair.assignedTechnicianUid) {
    repair.assignedTechnicianUid = params.staffUid;
    repair.assignedTechnicianName = params.staffName;
  }
  repair.updatedAt = ts;

  const movement: StockMovementRecord = {
    id: makeServerId('mov'),
    locationId: inv.locationId,
    productId: inv.productId,
    productName: inv.productName,
    type: 'repair_part_usage',
    quantityDelta: -qty,
    previousQty: prevQty,
    newQty,
    referenceId: repair.ticketNumber,
    note: `Used on ${repair.deviceBrand} ${repair.deviceModel}`,
    performedByUid: params.staffUid,
    performedByName: params.staffName,
    createdAt: ts,
  };
  storeState.movements = [movement, ...storeState.movements];
  storeState.pendingSync.push({
    syncId: makeServerId('sync'),
    kind: 'consume_repair_part',
    repairId: repair.id,
    partsUsed: repair.partsUsed,
    finalCost: repair.finalCost,
    inventoryId: inv.id,
    quantity: newQty,
    updatedByUid: params.staffUid,
    movement,
  });
  saveStoreToDisk();
}

export function createMpesaTransactionInStore(tx: MpesaTransactionRecord): void {
  storeState.mpesaTransactions = [tx, ...storeState.mpesaTransactions].slice(0, 200);
  saveStoreToDisk();
}

export function findMpesaTransactionByCheckoutId(
  checkoutRequestId: string
): MpesaTransactionRecord | undefined {
  return storeState.mpesaTransactions.find(
    (t) => t.checkoutRequestId === checkoutRequestId
  );
}

export function updateMpesaTransactionInStore(
  checkoutRequestId: string,
  updates: Partial<Omit<MpesaTransactionRecord, 'id' | 'checkoutRequestId' | 'callbackToken'>>
): MpesaTransactionRecord | undefined {
  const tx = findMpesaTransactionByCheckoutId(checkoutRequestId);
  if (!tx) return undefined;
  Object.assign(tx, updates, { updatedAt: Date.now() });
  saveStoreToDisk();
  return tx;
}

export function listRecentMpesaTransactions(limit = 30): MpesaTransactionRecord[] {
  return storeState.mpesaTransactions.slice(0, limit);
}

