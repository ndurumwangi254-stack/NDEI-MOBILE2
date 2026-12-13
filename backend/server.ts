import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };
import {
  acknowledgePendingSync,
  applyOwnerSnapshot,
  cancelSaleInStore,
  consumeRepairPartInStore,
  createMpesaTransactionInStore,
  createRepairInStore,
  createSaleInStore,
  findMpesaTransactionByCheckoutId,
  findStaffDirectoryMember,
  getStoreState,
  listRecentMpesaTransactions,
  makeServerId,
  settleSaleInStore,
  updateMpesaTransactionInStore,
  updateRepairInStore,
  upsertStaffInStore,
} from './posStore.ts';
import type {
  MpesaTransactionRecord,
  PayMethod,
  PayStatus,
  SaleLineItemRecord,
  StaffRole,
} from './posStore.ts';
import {
  buildCallbackUrl,
  getMpesaConfig,
  initiateDarajaStkPush,
  normalizeKenyanMpesaPhone,
  queryDarajaStkStatus,
  verifyCallbackTokenEqual,
} from './mpesaDaraja.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const PHOTOS_DIR = path.resolve(ROOT_DIR, '.data', 'product-photos');

const IS_PROD = process.env.NODE_ENV === 'production';

function resolvePort(): number {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--port' && args[i + 1]) {
      const parsed = Number(args[i + 1]);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    } else if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length));
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  const envPort = Number(process.env.PORT);
  const nginxPort = Number(process.env.NGINX_PORT);
  if (Number.isFinite(envPort) && envPort > 0 && (IS_PROD || envPort !== nginxPort)) {
    return envPort;
  }
  const defaultPort = Number(process.env.DEFAULT_APP_PORT);
  return Number.isFinite(defaultPort) && defaultPort > 0 ? defaultPort : 3000;
}

const PORT = resolvePort();

if (!getApps().length) {
  initializeApp({
    projectId: firebaseConfig.projectId,
  });
}
const adminAuth = getAuth();

const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

const PRIMARY_OWNER_EMAIL = 'ndurumwangi254@gmail.com';
const verifyAttempts = new Map<string, { count: number; resetAt: number }>();

function checkVerifyRateLimit(clientKey: string): boolean {
  const now = Date.now();
  const entry = verifyAttempts.get(clientKey);
  if (!entry || now > entry.resetAt) {
    verifyAttempts.set(clientKey, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 25) {
    return false;
  }
  entry.count += 1;
  return true;
}

function hashPasswordScrypt(password: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(password, salt, 64, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(`${salt}:${derivedKey.toString('hex')}`);
    });
  });
}

function verifyPasswordScrypt(password: string, storedHash: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const parts = storedHash.split(':');
    if (parts.length !== 2) {
      resolve(false);
      return;
    }
    const [salt, keyHex] = parts;
    if (!/^[0-9a-f]{32}$/i.test(salt) || !/^[0-9a-f]{128}$/i.test(keyHex)) {
      resolve(false);
      return;
    }
    const keyBuffer = Buffer.from(keyHex, 'hex');
    crypto.scrypt(password, salt, 64, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      if (keyBuffer.length !== derivedKey.length) {
        resolve(false);
        return;
      }
      resolve(crypto.timingSafeEqual(keyBuffer, derivedKey));
    });
  });
}

interface StaffSessionClaims {
  uid: string;
  email: string;
  displayName: string;
  role: StaffRole;
  locationId: string;
  exp: number;
}

function signStaffToken(claims: StaffSessionClaims): string {
  const payload = Buffer.from(JSON.stringify(claims), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyStaffToken(token: string): StaffSessionClaims | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  const a = Buffer.from(sig, 'utf-8');
  const b = Buffer.from(expectedSig, 'utf-8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as StaffSessionClaims;
    if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
      return null;
    }
    if (!parsed.uid || !parsed.email || !parsed.role) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

interface StaffRequest extends Request {
  staff?: StaffSessionClaims;
}

interface OwnerRequest extends Request {
  ownerEmail?: string;
}

function requireStaffSession(req: StaffRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing staff session token.' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  const claims = verifyStaffToken(token);
  if (!claims) {
    res.status(401).json({ error: 'Staff session expired or invalid. Please sign in again.' });
    return;
  }

  const store = getStoreState();
  const dirEntry = store.staffDirectory.find(
    (m) => m.email.toLowerCase() === claims.email.toLowerCase()
  );
  if (!dirEntry || !dirEntry.active) {
    res.status(401).json({ error: 'This staff account was suspended or removed by Mr. Ndei.' });
    return;
  }

  req.staff = {
    ...claims,
    role: dirEntry.role,
    locationId: dirEntry.locationId || claims.locationId,
    displayName: dirEntry.fullName || claims.displayName,
  };
  next();
}

async function requireOwnerAuth(
  req: OwnerRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing owner authorization token.' });
    return;
  }
  const idToken = authHeader.slice('Bearer '.length).trim();
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    const email = (decoded.email || '').trim().toLowerCase();
    if (!email || !decoded.email_verified) {
      res.status(403).json({ error: 'Verified Google email required for owner sync.' });
      return;
    }
    const store = getStoreState();
    const dirOwner = store.staffDirectory.find(
      (m) => m.email.toLowerCase() === email && m.active && m.role === 'owner'
    );
    if (email !== PRIMARY_OWNER_EMAIL && !dirOwner) {
      res.status(403).json({ error: 'Only the shop owner can authorize this sync.' });
      return;
    }
    req.ownerEmail = email;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired owner authorization token.' });
  }
}

interface OperatorRequest extends Request {
  operator?: {
    uid: string;
    email: string;
    displayName: string;
    role: StaffRole;
  };
}

async function requirePosOperatorAuth(
  req: OperatorRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required to process POS payments.' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();

  // 1. Check direct staff HMAC session token
  const claims = verifyStaffToken(token);
  if (claims) {
    const store = getStoreState();
    const dirEntry = store.staffDirectory.find(
      (m) => m.email.toLowerCase() === claims.email.toLowerCase()
    );
    if (!dirEntry || !dirEntry.active) {
      res.status(401).json({ error: 'This staff account is inactive or removed.' });
      return;
    }
    if (dirEntry.role !== 'attendant' && dirEntry.role !== 'owner') {
      res.status(403).json({ error: 'Only attendants or the shop owner can manage M-Pesa payments.' });
      return;
    }
    req.operator = {
      uid: claims.uid,
      email: claims.email,
      displayName: dirEntry.fullName || claims.displayName,
      role: dirEntry.role,
    };
    next();
    return;
  }

  // 2. Otherwise verify Firebase ID token (Owner or Google-authenticated staff)
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = (decoded.email || '').trim().toLowerCase();
    if (!email) {
      res.status(403).json({ error: 'Valid account email required.' });
      return;
    }
    const store = getStoreState();
    const dirEntry = store.staffDirectory.find(
      (m) => m.email.toLowerCase() === email && m.active
    );
    const isPrimaryOwner = email === PRIMARY_OWNER_EMAIL && Boolean(decoded.email_verified);
    if (!isPrimaryOwner && (!dirEntry || (dirEntry.role !== 'owner' && dirEntry.role !== 'attendant'))) {
      res.status(403).json({ error: 'Only attendants or the shop owner can manage M-Pesa payments.' });
      return;
    }
    req.operator = {
      uid: decoded.uid,
      email,
      displayName: dirEntry?.fullName || decoded.name || email.split('@')[0],
      role: isPrimaryOwner ? 'owner' : dirEntry!.role,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Session expired or unauthorized. Please sign in again.' });
  }
}

function buildWorkspaceForStaff(staff: StaffSessionClaims) {
  const store = getStoreState();
  const products =
    staff.role === 'owner'
      ? store.products
      : store.products.map((p) => ({
          ...p,
          costPrice: 0,
        }));

  const sales = staff.role === 'owner' || staff.role === 'attendant' ? store.sales : [];
  const repairs =
    staff.role === 'technician'
      ? store.repairs.filter(
          (r) => r.assignedTechnicianUid === staff.uid || r.assignedTechnicianUid === ''
        )
      : store.repairs;

  return {
    profile: {
      uid: staff.uid,
      email: staff.email,
      displayName: staff.displayName,
      role: staff.role,
      locationId: staff.locationId,
      active: true,
    },
    locations: store.locations,
    products,
    inventory: store.inventory,
    sales,
    repairs,
    staffRoster: store.staffRoster,
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '2mb' }));

  app.post('/api/staff-credentials/hash', async (req, res) => {
    const body = req.body as { password?: unknown } | undefined;
    const password = body?.password;
    if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      return;
    }
    try {
      const passwordHash = await hashPasswordScrypt(password);
      res.json({ passwordHash });
    } catch {
      res.status(500).json({ error: 'Unable to hash staff password.' });
    }
  });

  app.post('/api/staff-credentials/verify', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (!checkVerifyRateLimit(clientIp)) {
      res.status(429).json({ error: 'Too many login attempts. Wait a minute and try again.' });
      return;
    }

    const body = req.body as { password?: unknown; passwordHash?: unknown } | undefined;
    const password = body?.password;
    const passwordHash = body?.passwordHash;

    if (
      typeof password !== 'string' ||
      password.length === 0 ||
      password.length > 128 ||
      typeof passwordHash !== 'string' ||
      passwordHash.length > 200
    ) {
      res.status(400).json({ valid: false, error: 'Invalid credential payload.' });
      return;
    }

    try {
      const valid = await verifyPasswordScrypt(password, passwordHash);
      res.json({ valid });
    } catch {
      res.status(500).json({ valid: false, error: 'Credential verification failed.' });
    }
  });

  // Direct password-only staff login (no Google prompt or extra verification)
  app.post('/api/auth/staff-login', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (!checkVerifyRateLimit(clientIp)) {
      res.status(429).json({ error: 'Too many login attempts. Wait a minute and try again.' });
      return;
    }

    const body = req.body as { loginIdentifier?: unknown; password?: unknown } | undefined;
    const loginIdentifier = body?.loginIdentifier;
    const password = body?.password;

    if (
      typeof loginIdentifier !== 'string' ||
      loginIdentifier.trim().length < 3 ||
      loginIdentifier.trim().length > 120 ||
      typeof password !== 'string' ||
      password.length === 0 ||
      password.length > 128
    ) {
      res.status(400).json({ error: 'Enter your username and password.' });
      return;
    }

    const store = getStoreState();
    if (store.syncedAt === 0 && store.staffDirectory.length === 0) {
      res.status(404).json({
        code: 'store_not_synced',
        error: 'Shop staff directory is not synced yet. Ask Mr. Ndei to sign in once on Owner Dashboard.',
      });
      return;
    }

    const entry = findStaffDirectoryMember(loginIdentifier);
    if (!entry) {
      res.status(401).json({
        error: 'Invalid username or password. Check with Mr. Ndei for your login details.',
      });
      return;
    }

    if (!entry.active) {
      res.status(403).json({ error: 'This staff account is suspended. Contact Mr. Ndei.' });
      return;
    }

    if (entry.role === 'owner') {
      res.status(403).json({
        error: 'Owner Oversight accounts must sign in with Google.',
      });
      return;
    }

    if (!entry.passwordHash) {
      res.status(400).json({
        code: 'no_terminal_password',
        error: 'No password has been set for this staff account. Ask Mr. Ndei to reset your password.',
      });
      return;
    }

    try {
      const valid = await verifyPasswordScrypt(password, entry.passwordHash);
      if (!valid) {
        res.status(401).json({
          error: 'Invalid username or password. Check with Mr. Ndei for your login details.',
        });
        return;
      }

      const claims: StaffSessionClaims = {
        uid: entry.uid || entry.email,
        email: entry.email,
        displayName: entry.fullName,
        role: entry.role,
        locationId: entry.locationId || 'karatina-main',
        exp: Date.now() + 12 * 60 * 60 * 1000,
      };
      const token = signStaffToken(claims);
      res.json({
        token,
        workspace: buildWorkspaceForStaff(claims),
      });
    } catch {
      res.status(500).json({ error: 'Credential verification failed.' });
    }
  });

  app.get('/api/pos/workspace', requireStaffSession, (req: StaffRequest, res) => {
    res.json(buildWorkspaceForStaff(req.staff!));
  });

  app.post('/api/pos/sales', requireStaffSession, (req: StaffRequest, res) => {
    const staff = req.staff!;
    if (staff.role !== 'attendant' && staff.role !== 'owner') {
      res.status(403).json({ error: 'Only shop attendants or owner can process POS sales.' });
      return;
    }
    const body = req.body as {
      locationId?: unknown;
      customerName?: unknown;
      customerPhone?: unknown;
      items?: unknown;
      discount?: unknown;
      paymentMethod?: unknown;
      mpesaRef?: unknown;
      amountReceived?: unknown;
      changeDue?: unknown;
      paymentStatus?: unknown;
    };

    if (
      typeof body.locationId !== 'string' ||
      !Array.isArray(body.items) ||
      typeof body.paymentMethod !== 'string' ||
      !['cash', 'mpesa', 'card', 'credit'].includes(body.paymentMethod) ||
      typeof body.paymentStatus !== 'string' ||
      !['paid', 'unpaid'].includes(body.paymentStatus)
    ) {
      res.status(400).json({ error: 'Invalid POS order payload.' });
      return;
    }

    try {
      const sale = createSaleInStore({
        locationId: body.locationId,
        attendantUid: staff.uid,
        attendantName: staff.displayName,
        customerName: typeof body.customerName === 'string' ? body.customerName : '',
        customerPhone: typeof body.customerPhone === 'string' ? body.customerPhone : '',
        items: body.items as SaleLineItemRecord[],
        discount: Number(body.discount) || 0,
        paymentMethod: body.paymentMethod as PayMethod,
        mpesaRef: typeof body.mpesaRef === 'string' ? body.mpesaRef : '',
        amountReceived: typeof body.amountReceived === 'number' ? body.amountReceived : undefined,
        changeDue: typeof body.changeDue === 'number' ? body.changeDue : undefined,
        paymentStatus: body.paymentStatus as PayStatus,
      });
      res.json({ sale, workspace: buildWorkspaceForStaff(staff) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to record sale.' });
    }
  });

  app.post('/api/pos/sales/:saleId/settle', requireStaffSession, (req: StaffRequest, res) => {
    const staff = req.staff!;
    if (staff.role !== 'attendant' && staff.role !== 'owner') {
      res.status(403).json({ error: 'Only shop attendants or owner can settle orders.' });
      return;
    }
    const saleId = String(req.params.saleId || '');
    const body = req.body as {
      paymentMethod?: unknown;
      mpesaRef?: unknown;
      amountReceived?: unknown;
      changeDue?: unknown;
    };
    if (
      typeof body.paymentMethod !== 'string' ||
      !['cash', 'mpesa', 'card', 'credit'].includes(body.paymentMethod)
    ) {
      res.status(400).json({ error: 'Invalid payment method.' });
      return;
    }
    try {
      settleSaleInStore({
        saleId,
        paymentMethod: body.paymentMethod as PayMethod,
        mpesaRef: typeof body.mpesaRef === 'string' ? body.mpesaRef : '',
        amountReceived: typeof body.amountReceived === 'number' ? body.amountReceived : undefined,
        changeDue: typeof body.changeDue === 'number' ? body.changeDue : undefined,
        settledByUid: staff.uid,
        settledByName: staff.displayName,
      });
      res.json({ workspace: buildWorkspaceForStaff(staff) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to settle sale.' });
    }
  });

  app.post('/api/pos/sales/:saleId/cancel', requireStaffSession, (req: StaffRequest, res) => {
    const staff = req.staff!;
    if (staff.role !== 'attendant' && staff.role !== 'owner') {
      res.status(403).json({ error: 'Only shop attendants or owner can cancel orders.' });
      return;
    }
    const saleId = String(req.params.saleId || '');
    const body = req.body as { cancelReason?: unknown };
    if (typeof body.cancelReason !== 'string') {
      res.status(400).json({ error: 'Cancellation reason is required.' });
      return;
    }
    try {
      cancelSaleInStore({
        saleId,
        cancelReason: body.cancelReason,
        cancelledByUid: staff.uid,
        cancelledByName: staff.displayName,
      });
      res.json({ workspace: buildWorkspaceForStaff(staff) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to cancel sale.' });
    }
  });

  app.post('/api/pos/repairs', requireStaffSession, (req: StaffRequest, res) => {
    const staff = req.staff!;
    const body = req.body as {
      locationId?: unknown;
      customerName?: unknown;
      customerPhone?: unknown;
      deviceBrand?: unknown;
      deviceModel?: unknown;
      imeiOrSerial?: unknown;
      issueDescription?: unknown;
      estimatedCost?: unknown;
      assignedTechnicianUid?: unknown;
      assignedTechnicianName?: unknown;
    };

    if (
      typeof body.locationId !== 'string' ||
      typeof body.customerName !== 'string' ||
      typeof body.customerPhone !== 'string' ||
      typeof body.deviceBrand !== 'string' ||
      typeof body.deviceModel !== 'string' ||
      typeof body.issueDescription !== 'string'
    ) {
      res.status(400).json({ error: 'Missing required repair intake details.' });
      return;
    }

    try {
      const repair = createRepairInStore({
        locationId: body.locationId,
        customerName: body.customerName,
        customerPhone: body.customerPhone,
        deviceBrand: body.deviceBrand,
        deviceModel: body.deviceModel,
        imeiOrSerial: typeof body.imeiOrSerial === 'string' ? body.imeiOrSerial : '',
        issueDescription: body.issueDescription,
        estimatedCost: Number(body.estimatedCost) || 0,
        assignedTechnicianUid:
          typeof body.assignedTechnicianUid === 'string' ? body.assignedTechnicianUid : '',
        assignedTechnicianName:
          typeof body.assignedTechnicianName === 'string' ? body.assignedTechnicianName : 'Unassigned',
        createdByUid: staff.uid,
      });
      res.json({ repair, workspace: buildWorkspaceForStaff(staff) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create repair ticket.' });
    }
  });

  app.patch('/api/pos/repairs/:repairId', requireStaffSession, (req: StaffRequest, res) => {
    const staff = req.staff!;
    const repairId = String(req.params.repairId || '');
    const body = req.body as { updates?: unknown };
    if (!body.updates || typeof body.updates !== 'object' || Array.isArray(body.updates)) {
      res.status(400).json({ error: 'Invalid repair update payload.' });
      return;
    }
    try {
      updateRepairInStore({
        repairId,
        actorUid: staff.uid,
        actorRole: staff.role,
        updates: body.updates as Record<string, unknown>,
      });
      res.json({ workspace: buildWorkspaceForStaff(staff) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update repair.' });
    }
  });

  app.post('/api/pos/repairs/:repairId/parts', requireStaffSession, (req: StaffRequest, res) => {
    const staff = req.staff!;
    if (staff.role !== 'technician' && staff.role !== 'owner') {
      res.status(403).json({ error: 'Only technicians or owner can deduct repair spare parts.' });
      return;
    }
    const repairId = String(req.params.repairId || '');
    const body = req.body as { inventoryId?: unknown; quantity?: unknown };
    if (typeof body.inventoryId !== 'string') {
      res.status(400).json({ error: 'Missing spare part inventory item.' });
      return;
    }
    try {
      consumeRepairPartInStore({
        repairId,
        inventoryId: body.inventoryId,
        quantity: Number(body.quantity) || 0,
        staffUid: staff.uid,
        staffName: staff.displayName,
        staffRole: staff.role,
      });
      res.json({ workspace: buildWorkspaceForStaff(staff) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to deduct spare part.' });
    }
  });

  app.post('/api/pos/sync-snapshot', requireOwnerAuth, (req, res) => {
    const snapshot = req.body as Record<string, unknown>;
    applyOwnerSnapshot(snapshot);
    res.json({ ok: true, pendingCount: getStoreState().pendingSync.length });
  });

  app.post('/api/pos/staff-sync', requireOwnerAuth, (req, res) => {
    const body = req.body as {
      action?: 'upsert' | 'toggle_active' | 'update_password' | 'remove';
      directoryEntry?: Record<string, unknown>;
      rosterMember?: Record<string, unknown>;
      email?: string;
      active?: boolean;
      passwordHash?: string;
    };
    if (!body || !body.action) {
      res.status(400).json({ error: 'Invalid staff sync payload.' });
      return;
    }
    upsertStaffInStore({
      action: body.action,
      directoryEntry: body.directoryEntry as never,
      rosterMember: body.rosterMember as never,
      email: body.email,
      active: body.active,
      passwordHash: body.passwordHash,
    });
    res.json({ ok: true });
  });

  app.get('/api/pos/pending-sync', requireOwnerAuth, (_req, res) => {
    res.json({ ops: getStoreState().pendingSync });
  });

  app.post('/api/pos/ack-sync', requireOwnerAuth, (req, res) => {
    const body = req.body as { syncIds?: unknown };
    const syncIds = Array.isArray(body.syncIds)
      ? body.syncIds.filter((s): s is string => typeof s === 'string')
      : [];
    acknowledgePendingSync(syncIds);
    res.json({ ok: true });
  });

  app.post('/api/products/photo', requireOwnerAuth, (req, res) => {
    const body = req.body as { dataUrl?: unknown } | undefined;
    const dataUrl = body?.dataUrl;
    if (typeof dataUrl !== 'string' || dataUrl.length < 30 || dataUrl.length > 2_200_000) {
      res.status(400).json({ error: 'Invalid or oversized product image.' });
      return;
    }

    const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!match) {
      res.status(400).json({ error: 'Photo must be a valid JPEG, PNG, or WebP image.' });
      return;
    }

    const mimeSubtype = match[1];
    const ext = mimeSubtype === 'jpeg' ? 'jpg' : mimeSubtype;
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length === 0 || buffer.length > 1_500_000) {
      res.status(400).json({ error: 'Product photo must be under 1.5 MB.' });
      return;
    }

    try {
      if (!fs.existsSync(PHOTOS_DIR)) {
        fs.mkdirSync(PHOTOS_DIR, { recursive: true });
      }
      const filename = `prod_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
      const targetPath = path.resolve(PHOTOS_DIR, filename);
      if (!targetPath.startsWith(PHOTOS_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid file destination.' });
        return;
      }
      fs.writeFileSync(targetPath, buffer);
      res.json({ photoUrl: `/api/products/photo/${filename}` });
    } catch {
      res.status(500).json({ error: 'Unable to save product photo.' });
    }
  });

  app.get('/api/products/photo/:filename', (req, res) => {
    const filename = String(req.params.filename || '');
    if (!/^[a-zA-Z0-9_\-]+\.(jpg|png|webp)$/.test(filename)) {
      res.status(400).end();
      return;
    }
    const targetPath = path.resolve(PHOTOS_DIR, filename);
    if (!targetPath.startsWith(PHOTOS_DIR + path.sep) || !fs.existsSync(targetPath)) {
      res.status(404).end();
      return;
    }
    const ext = path.extname(filename).toLowerCase();
    const contentType =
      ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(targetPath);
  });

  // ---------------------------------------------------------------------------
  // M-Pesa Daraja STK Push Integration Routes
  // ---------------------------------------------------------------------------
  app.get('/api/mpesa/status', requirePosOperatorAuth, (req: OperatorRequest, res) => {
    const cfg = getMpesaConfig();
    const recent =
      req.operator?.role === 'owner'
        ? listRecentMpesaTransactions(25).map(({ callbackToken: _hidden, ...rest }) => rest)
        : [];
    res.json({
      configured: cfg.configured,
      env: cfg.env,
      transactionType: cfg.transactionType,
      shortcodeMasked: cfg.shortcodeMasked,
      missingFields: req.operator?.role === 'owner' ? cfg.missingFields : [],
      recentTransactions: recent,
    });
  });

  app.post('/api/mpesa/stk-push', requirePosOperatorAuth, async (req: OperatorRequest, res) => {
    const operator = req.operator!;
    const cfg = getMpesaConfig();
    if (!cfg.configured) {
      res.status(503).json({
        code: 'mpesa_not_configured',
        error:
          'M-Pesa Daraja API credentials are not configured yet. Ask Mr. Ndei to add MPESA_CONSUMER_KEY, MPESA_CONSUMER_SECRET, MPESA_SHORTCODE, and MPESA_PASSKEY in Settings → Secrets, or enter the M-Pesa confirmation code manually.',
      });
      return;
    }

    const body = req.body as {
      phone?: unknown;
      amount?: unknown;
      accountReference?: unknown;
      transactionDesc?: unknown;
      contextType?: unknown;
      referenceId?: unknown;
    };

    if (typeof body?.phone !== 'string' || typeof body?.amount !== 'number') {
      res.status(400).json({ error: 'Customer M-Pesa phone number and payment amount are required.' });
      return;
    }

    const roundedAmount = Math.round(body.amount);
    if (!Number.isFinite(roundedAmount) || roundedAmount < 1 || roundedAmount > 500_000) {
      res.status(400).json({ error: 'M-Pesa STK Push amount must be between KES 1 and KES 500,000.' });
      return;
    }

    let normalizedPhone = '';
    try {
      normalizedPhone = normalizeKenyanMpesaPhone(body.phone);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid phone number.' });
      return;
    }

    const contextType: MpesaTransactionRecord['contextType'] =
      body.contextType === 'credit_settle' || body.contextType === 'repair_settle'
        ? body.contextType
        : 'sale';
    const accountReference =
      typeof body.accountReference === 'string' && body.accountReference.trim()
        ? body.accountReference.trim().slice(0, 20)
        : 'NdeiMobile';
    const transactionDesc =
      typeof body.transactionDesc === 'string' && body.transactionDesc.trim()
        ? body.transactionDesc.trim().slice(0, 30)
        : 'Ndei POS Pay';

    const callbackToken = crypto.randomBytes(16).toString('hex');
    const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '');
    const callbackUrl = buildCallbackUrl(callbackToken, hostHeader);

    try {
      const result = await initiateDarajaStkPush({
        config: cfg,
        phone: normalizedPhone,
        amount: roundedAmount,
        accountReference,
        transactionDesc,
        callbackUrl,
      });

      const txRecord: MpesaTransactionRecord = {
        id: makeServerId('mpesa'),
        checkoutRequestId: result.checkoutRequestId,
        merchantRequestId: result.merchantRequestId,
        callbackToken,
        phone: normalizedPhone,
        amount: roundedAmount,
        accountReference,
        transactionDesc,
        contextType,
        referenceId:
          typeof body.referenceId === 'string' ? body.referenceId.slice(0, 128) : undefined,
        initiatedByUid: operator.uid,
        initiatedByName: operator.displayName,
        status: 'pending',
        resultDesc: result.customerMessage,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      createMpesaTransactionInStore(txRecord);

      res.json({
        checkoutRequestId: txRecord.checkoutRequestId,
        merchantRequestId: txRecord.merchantRequestId,
        phone: txRecord.phone,
        amount: txRecord.amount,
        status: txRecord.status,
        customerMessage: result.customerMessage,
      });
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Unable to reach Safaricom M-Pesa. Check connection or enter M-Pesa code manually.',
      });
    }
  });

  app.get(
    '/api/mpesa/stk-status/:checkoutRequestId',
    requirePosOperatorAuth,
    async (req: OperatorRequest, res) => {
      const checkoutRequestId = String(req.params.checkoutRequestId || '').trim();
      if (!checkoutRequestId || checkoutRequestId.length > 120) {
        res.status(400).json({ error: 'Invalid CheckoutRequestID.' });
        return;
      }

      const tx = findMpesaTransactionByCheckoutId(checkoutRequestId);
      if (!tx) {
        res.status(404).json({ error: 'M-Pesa checkout request not found.' });
        return;
      }

      if (tx.status !== 'pending') {
        res.json({
          checkoutRequestId: tx.checkoutRequestId,
          status: tx.status,
          phone: tx.phone,
          amount: tx.amount,
          mpesaReceiptNumber: tx.mpesaReceiptNumber || '',
          resultCode: tx.resultCode,
          resultDesc: tx.resultDesc || '',
        });
        return;
      }

      const cfg = getMpesaConfig();
      if (!cfg.configured) {
        res.json({
          checkoutRequestId: tx.checkoutRequestId,
          status: tx.status,
          phone: tx.phone,
          amount: tx.amount,
          mpesaReceiptNumber: '',
          resultDesc: tx.resultDesc || 'Waiting for M-Pesa confirmation...',
        });
        return;
      }

      try {
        const queryResult = await queryDarajaStkStatus({
          config: cfg,
          checkoutRequestId,
        });
        if (queryResult.status !== 'pending') {
          const fallbackReceipt =
            queryResult.status === 'paid' && !tx.mpesaReceiptNumber
              ? `MPESA-${checkoutRequestId.slice(-8).toUpperCase()}`
              : tx.mpesaReceiptNumber;
          const updated = updateMpesaTransactionInStore(checkoutRequestId, {
            status: queryResult.status,
            resultCode: queryResult.resultCode,
            resultDesc: queryResult.resultDesc,
            mpesaReceiptNumber: fallbackReceipt,
          });
          res.json({
            checkoutRequestId,
            status: updated?.status || queryResult.status,
            phone: tx.phone,
            amount: tx.amount,
            mpesaReceiptNumber: updated?.mpesaReceiptNumber || '',
            resultCode: queryResult.resultCode,
            resultDesc: queryResult.resultDesc || '',
          });
          return;
        }
        res.json({
          checkoutRequestId,
          status: 'pending',
          phone: tx.phone,
          amount: tx.amount,
          mpesaReceiptNumber: '',
          resultDesc: queryResult.resultDesc || 'Waiting for customer to enter M-Pesa PIN...',
        });
      } catch {
        res.json({
          checkoutRequestId,
          status: tx.status,
          phone: tx.phone,
          amount: tx.amount,
          mpesaReceiptNumber: tx.mpesaReceiptNumber || '',
          resultDesc: 'Checking M-Pesa status...',
        });
      }
    }
  );

  app.post('/api/mpesa/callback', (req, res) => {
    const providedToken = typeof req.query.token === 'string' ? req.query.token : '';
    const body = req.body as {
      Body?: {
        stkCallback?: {
          MerchantRequestID?: unknown;
          CheckoutRequestID?: unknown;
          ResultCode?: unknown;
          ResultDesc?: unknown;
          CallbackMetadata?: {
            Item?: Array<{ Name?: unknown; Value?: unknown }>;
          };
        };
      };
    };

    const callback = body?.Body?.stkCallback;
    const checkoutRequestId =
      typeof callback?.CheckoutRequestID === 'string' ? callback.CheckoutRequestID : '';

    if (!checkoutRequestId) {
      res.status(400).json({ ResultCode: 1, ResultDesc: 'Missing CheckoutRequestID' });
      return;
    }

    const tx = findMpesaTransactionByCheckoutId(checkoutRequestId);
    if (!tx || !verifyCallbackTokenEqual(tx.callbackToken, providedToken)) {
      res.status(403).json({ ResultCode: 1, ResultDesc: 'Unauthorized callback' });
      return;
    }

    const resultCode = Number(callback?.ResultCode);
    const resultDesc =
      typeof callback?.ResultDesc === 'string'
        ? callback.ResultDesc.slice(0, 240)
        : 'Callback received';

    if (resultCode === 0) {
      const items = Array.isArray(callback?.CallbackMetadata?.Item)
        ? callback!.CallbackMetadata!.Item
        : [];
      let receipt = '';
      let paidAmount = 0;
      let txDate = '';
      for (const item of items) {
        if (item?.Name === 'MpesaReceiptNumber' && typeof item.Value === 'string') {
          receipt = item.Value.trim().slice(0, 40);
        } else if (item?.Name === 'Amount' && item.Value !== undefined) {
          paidAmount = Number(item.Value) || 0;
        } else if (item?.Name === 'TransactionDate' && item.Value !== undefined) {
          txDate = String(item.Value).slice(0, 30);
        }
      }

      if (paidAmount > 0 && paidAmount < tx.amount) {
        updateMpesaTransactionInStore(checkoutRequestId, {
          status: 'failed',
          resultCode,
          resultDesc: `Paid amount (KES ${paidAmount}) is less than billed total (KES ${tx.amount}).`,
          mpesaReceiptNumber: receipt,
          transactionDate: txDate,
        });
      } else {
        updateMpesaTransactionInStore(checkoutRequestId, {
          status: 'paid',
          resultCode: 0,
          resultDesc,
          mpesaReceiptNumber: receipt || `MPESA-${checkoutRequestId.slice(-8).toUpperCase()}`,
          transactionDate: txDate,
        });
      }
    } else if (resultCode === 1032) {
      updateMpesaTransactionInStore(checkoutRequestId, {
        status: 'cancelled',
        resultCode,
        resultDesc: 'Customer cancelled the M-Pesa PIN prompt on their phone.',
      });
    } else {
      updateMpesaTransactionInStore(checkoutRequestId, {
        status: 'failed',
        resultCode: Number.isNaN(resultCode) ? undefined : resultCode,
        resultDesc,
      });
    }

    res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  if (!IS_PROD) {
    const vitePromise = import('vite').then(({ createServer: createViteServer }) =>
      createViteServer({
        configFile: path.resolve(ROOT_DIR, 'vite.config.ts'),
        server: { middlewareMode: true },
        appType: 'custom',
      })
    );
    vitePromise.catch((err) => {
      console.error('Failed to initialize Vite dev server:', err);
    });

    app.use(async (req, res, next) => {
      if (req.originalUrl.startsWith('/api/')) {
        next();
        return;
      }
      try {
        const vite = await vitePromise;
        vite.middlewares(req, res, async (err?: unknown) => {
          if (err) {
            vite.ssrFixStacktrace(err as Error);
            next(err);
            return;
          }
          if (res.headersSent) {
            return;
          }
          try {
            const indexPath = path.resolve(ROOT_DIR, 'frontend', 'index.html');
            const template = fs.readFileSync(indexPath, 'utf-8');
            const html = await vite.transformIndexHtml(req.originalUrl, template);
            res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
          } catch (htmlErr) {
            vite.ssrFixStacktrace(htmlErr as Error);
            next(htmlErr);
          }
        });
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.originalUrl.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Ndei Mobile POS server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
