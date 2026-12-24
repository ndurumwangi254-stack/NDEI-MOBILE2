import {
  createUserWithEmailAndPassword,
  signOut as firebaseSignOut,
  updateProfile
} from "firebase/auth";
import {
  Timestamp,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch
} from "firebase/firestore";
import { auth, db, getStaffCreatorAuth, handleFirestoreError, OperationType } from "./firebase";
let activeStaffSessionToken = null;
let staffWorkspaceListener = null;
function setActiveStaffSessionToken(token, listener) {
  activeStaffSessionToken = token;
  if (listener !== void 0) {
    staffWorkspaceListener = listener;
  }
}
function getActiveStaffSessionToken() {
  return activeStaffSessionToken;
}
function hydrateTimestampValue(val) {
  if (val && typeof val === "object" && "seconds" in val && "nanoseconds" in val && typeof val.seconds === "number" && typeof val.nanoseconds === "number") {
    const raw = val;
    return new Timestamp(raw.seconds, raw.nanoseconds);
  }
  return val;
}
function hydrateRecordTimestamps(record) {
  if (!record || typeof record !== "object") return record;
  const copy = { ...record };
  for (const field of ["createdAt", "updatedAt", "paidAt", "cancelledAt"]) {
    if (field in copy && copy[field] != null) {
      copy[field] = hydrateTimestampValue(copy[field]);
    }
  }
  return copy;
}
function hydrateStaffWorkspace(raw) {
  return {
    profile: hydrateRecordTimestamps(raw.profile),
    locations: (raw.locations || []).map(hydrateRecordTimestamps),
    products: (raw.products || []).map(hydrateRecordTimestamps),
    inventory: (raw.inventory || []).map(hydrateRecordTimestamps),
    sales: (raw.sales || []).map(hydrateRecordTimestamps),
    repairs: (raw.repairs || []).map(hydrateRecordTimestamps),
    staffRoster: (raw.staffRoster || []).map(hydrateRecordTimestamps)
  };
}
async function staffApiFetch(url, init = {}) {
  if (!activeStaffSessionToken) {
    throw new Error("Staff session expired. Please sign in again.");
  }
  const resp = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${activeStaffSessionToken}`,
      ...init.headers || {}
    }
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || "Unable to complete shop operation.");
  }
  return data;
}
async function loginDirectStaff(loginIdentifier, password) {
  const resp = await fetch("/api/auth/staff-login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ loginIdentifier, password })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.token || !data.workspace) {
    const err = new Error(data.error || "Invalid username or password.");
    err.code = data.code;
    throw err;
  }
  return {
    token: data.token,
    workspace: hydrateStaffWorkspace(data.workspace)
  };
}
async function fetchDirectStaffWorkspace() {
  const raw = await staffApiFetch("/api/pos/workspace");
  return hydrateStaffWorkspace(raw);
}
async function getOwnerBearerHeader() {
  const current = auth.currentUser;
  if (!current) return null;
  try {
    const token = await current.getIdToken();
    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`
    };
  } catch {
    return null;
  }
}
async function syncSnapshotToServer(snapshot) {
  const headers = await getOwnerBearerHeader();
  if (!headers) return false;
  try {
    const resp = await fetch("/api/pos/sync-snapshot", {
      method: "POST",
      headers,
      body: JSON.stringify(snapshot)
    });
    if (!resp.ok) {
      console.warn("Staff snapshot sync returned HTTP", resp.status);
      return false;
    }
    return true;
  } catch (err) {
    console.warn("Staff snapshot sync failed:", err);
    return false;
  }
}
async function replayPendingSyncToFirestore() {
  const headers = await getOwnerBearerHeader();
  if (!headers) return 0;
  const resp = await fetch("/api/pos/pending-sync", { headers });
  if (!resp.ok) return 0;
  const data = await resp.json().catch(() => ({}));
  const ops = Array.isArray(data.ops) ? data.ops : [];
  if (ops.length === 0) return 0;
  const ackedIds = [];
  for (const op of ops) {
    const syncId = String(op.syncId || "");
    const kind = String(op.kind || "");
    try {
      if (kind === "dispense_sale") {
        const sale = op.sale;
        const invUpdates = op.inventoryUpdates || [];
        const movs = op.movements || [];
        const batch = writeBatch(db);
        const salePayload = {
          ...sale,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          paidAt: sale.paymentStatus === "paid" ? serverTimestamp() : null
        };
        batch.set(doc(db, "sales", sale.id), salePayload);
        for (const u of invUpdates) {
          batch.update(doc(db, "inventory", u.inventoryId), {
            quantity: u.quantity,
            updatedByUid: u.updatedByUid,
            updatedAt: serverTimestamp()
          });
          if (u.locationId === "karatina-main") {
            batch.update(doc(db, "public_catalog", u.productId), {
              inStock: u.quantity > 0,
              updatedAt: serverTimestamp()
            });
          }
        }
        for (const m of movs) {
          batch.set(doc(db, "stock_movements", m.id), {
            ...m,
            createdAt: serverTimestamp()
          });
        }
        await batch.commit();
        ackedIds.push(syncId);
      } else if (kind === "settle_sale") {
        await updateDoc(doc(db, "sales", String(op.saleId)), {
          paymentStatus: "paid",
          paymentMethod: op.paymentMethod,
          mpesaRef: op.mpesaRef || "",
          amountReceived: Number(op.amountReceived) || 0,
          changeDue: Number(op.changeDue) || 0,
          settledByUid: op.settledByUid,
          settledByName: op.settledByName,
          paidAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        ackedIds.push(syncId);
      } else if (kind === "cancel_sale") {
        const invUpdates = op.inventoryUpdates || [];
        const movs = op.movements || [];
        const batch = writeBatch(db);
        batch.update(doc(db, "sales", String(op.saleId)), {
          orderStatus: "cancelled",
          cancelledByUid: op.cancelledByUid,
          cancelledByName: op.cancelledByName,
          cancelReason: op.cancelReason,
          cancelledAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        for (const u of invUpdates) {
          batch.update(doc(db, "inventory", u.inventoryId), {
            quantity: u.quantity,
            updatedByUid: u.updatedByUid,
            updatedAt: serverTimestamp()
          });
          if (u.locationId === "karatina-main") {
            batch.update(doc(db, "public_catalog", u.productId), {
              inStock: u.quantity > 0,
              updatedAt: serverTimestamp()
            });
          }
        }
        for (const m of movs) {
          batch.set(doc(db, "stock_movements", m.id), {
            ...m,
            createdAt: serverTimestamp()
          });
        }
        await batch.commit();
        ackedIds.push(syncId);
      } else if (kind === "create_repair") {
        const repair = op.repair;
        if (!repair || !repair.id || !repair.locationId) {
          throw new Error("Repair sync op is missing repair ID or branch location.");
        }
        const phone = String(repair.customerPhone || "").trim();
        const issue = String(repair.issueDescription || "").trim();
        if (phone.length < 5 || phone.length > 30) {
          throw new Error(`Repair ${repair.ticketNumber || repair.id} has an invalid phone number (must be 5-30 chars).`);
        }
        if (issue.length < 3 || issue.length > 400) {
          throw new Error(`Repair ${repair.ticketNumber || repair.id} has an invalid issue description (must be 3-400 chars).`);
        }
        const locSnap = await getDoc(doc(db, "locations", String(repair.locationId)));
        if (!locSnap.exists()) {
          throw new Error(`Branch location "${repair.locationId}" does not exist in Firestore yet.`);
        }
        await setDoc(doc(db, "repairs", repair.id), {
          ...repair,
          customerPhone: phone,
          issueDescription: issue,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        ackedIds.push(syncId);
      } else if (kind === "update_repair") {
        await updateDoc(doc(db, "repairs", String(op.repairId)), {
          ...op.updates,
          updatedAt: serverTimestamp()
        });
        ackedIds.push(syncId);
      } else if (kind === "consume_repair_part") {
        const movement = op.movement;
        const batch = writeBatch(db);
        batch.update(doc(db, "inventory", String(op.inventoryId)), {
          quantity: Number(op.quantity),
          updatedByUid: op.updatedByUid,
          updatedAt: serverTimestamp()
        });
        batch.update(doc(db, "repairs", String(op.repairId)), {
          partsUsed: op.partsUsed,
          finalCost: Number(op.finalCost),
          updatedAt: serverTimestamp()
        });
        batch.set(doc(db, "stock_movements", movement.id), {
          ...movement,
          createdAt: serverTimestamp()
        });
        await batch.commit();
        ackedIds.push(syncId);
      }
    } catch (err) {
      console.error("Failed to replay staff op to Firestore:", kind, syncId, err);
    }
  }
  if (ackedIds.length > 0) {
    await fetch("/api/pos/ack-sync", {
      method: "POST",
      headers,
      body: JSON.stringify({ syncIds: ackedIds })
    }).catch(() => {
    });
  }
  return ackedIds.length;
}
async function pushStaffSyncToServer(payload) {
  const headers = await getOwnerBearerHeader();
  if (!headers) return false;
  try {
    const resp = await fetch("/api/pos/staff-sync", {
      method: "POST",
      headers,
      body: JSON.stringify(payload)
    });
    if (!resp.ok) {
      console.warn("Staff directory sync returned HTTP", resp.status);
      return false;
    }
    return true;
  } catch (err) {
    console.warn("Staff directory sync failed:", err);
    return false;
  }
}
function makeId(prefix) {
  const rand = Math.random().toString(36).substring(2, 8);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_\-]/g, "");
}
function formatKES(amount) {
  return `KES ${amount.toLocaleString("en-KE", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  })}`;
}
const STAFF_LOGIN_DOMAIN = "staff.ndeimobile.local";
function normalizeStaffLoginToEmail(rawLogin) {
  const clean = rawLogin.trim().toLowerCase();
  if (!clean) {
    throw new Error("Enter a login username or email.");
  }
  if (clean.includes("@")) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) || clean.length > 120) {
      throw new Error("Enter a valid email address.");
    }
    return { email: clean, username: clean };
  }
  if (!/^[a-z0-9._-]{3,40}$/.test(clean)) {
    throw new Error(
      "Username must be 3\u201340 characters using letters, numbers, dots, underscores, or hyphens."
    );
  }
  return { email: `${clean}@${STAFF_LOGIN_DOMAIN}`, username: clean };
}
async function syncSignedInUserProfile(uid, email, displayName) {
  const cleanEmail = email.trim().toLowerCase();
  const userRef = doc(db, "users", uid);
  try {
    const existingSnap = await getDoc(userRef);
    if (existingSnap.exists()) {
      const existingData = existingSnap.data();
      if (!existingData.active) {
        return existingData;
      }
      if (existingData.displayName !== displayName && displayName.trim().length > 0) {
        await updateDoc(userRef, {
          displayName: displayName.slice(0, 100),
          updatedAt: serverTimestamp()
        });
        await updateDoc(doc(db, "staff_roster", uid), {
          displayName: displayName.slice(0, 100),
          updatedAt: serverTimestamp()
        });
      }
      return existingData;
    }
    const isOwnerEmail = cleanEmail === "ndurumwangi254@gmail.com";
    let assignedRole = isOwnerEmail ? "owner" : null;
    let assignedLocation = "karatina-main";
    let specialty = isOwnerEmail ? "Shop Owner & Oversight" : "";
    if (!isOwnerEmail) {
      const dirRef = doc(db, "staff_directory", cleanEmail);
      const dirSnap = await getDoc(dirRef);
      if (!dirSnap.exists()) {
        return null;
      }
      const dirData = dirSnap.data();
      if (!dirData.active) {
        return null;
      }
      assignedRole = dirData.role;
      assignedLocation = dirData.locationId || "karatina-main";
      specialty = dirData.specialty || "";
    }
    if (!assignedRole) return null;
    const batch = writeBatch(db);
    const safeName = (displayName || cleanEmail.split("@")[0]).slice(0, 100);
    batch.set(userRef, {
      uid,
      email: cleanEmail,
      displayName: safeName,
      role: assignedRole,
      locationId: assignedLocation,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    batch.set(doc(db, "staff_roster", uid), {
      uid,
      displayName: safeName,
      role: assignedRole,
      locationId: assignedLocation,
      specialty: specialty.slice(0, 100),
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    await batch.commit();
    const createdSnap = await getDoc(userRef);
    return createdSnap.exists() ? createdSnap.data() : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }
}
async function dispensePosSale(params) {
  if (activeStaffSessionToken) {
    const resp = await staffApiFetch(
      "/api/pos/sales",
      {
        method: "POST",
        body: JSON.stringify(params)
      }
    );
    const hydrated = hydrateStaffWorkspace(resp.workspace);
    staffWorkspaceListener?.(hydrated);
    return hydrateRecordTimestamps(resp.sale);
  }
  const saleId = makeId("sale");
  const receiptNum = `NMA-${(/* @__PURE__ */ new Date()).getFullYear()}-${Math.floor(1e3 + Math.random() * 9e3)}`;
  const subtotal = params.items.reduce((sum, i) => sum + i.lineTotal, 0);
  const cleanDiscount = Math.max(0, Math.min(subtotal, params.discount));
  const totalAmount = Math.max(0, subtotal - cleanDiscount);
  try {
    await runTransaction(db, async (tx) => {
      const invSnaps = await Promise.all(
        params.items.map((item) => tx.get(doc(db, "inventory", item.inventoryId)))
      );
      for (let idx = 0; idx < params.items.length; idx++) {
        const snap = invSnaps[idx];
        const line = params.items[idx];
        if (!snap.exists()) {
          throw new Error(`Inventory item missing for ${line.productName}.`);
        }
        const inv = snap.data();
        if (inv.quantity < line.quantity) {
          throw new Error(
            `Insufficient stock for ${line.productName}. Available: ${inv.quantity}, Requested: ${line.quantity}.`
          );
        }
      }
      for (let idx = 0; idx < params.items.length; idx++) {
        const snap = invSnaps[idx];
        const line = params.items[idx];
        const inv = snap.data();
        const newQty = inv.quantity - line.quantity;
        tx.update(doc(db, "inventory", line.inventoryId), {
          quantity: newQty,
          updatedByUid: params.attendantUid,
          updatedAt: serverTimestamp()
        });
        const movId = makeId("mov");
        tx.set(doc(db, "stock_movements", movId), {
          id: movId,
          locationId: params.locationId,
          productId: line.productId,
          productName: line.productName,
          type: "sale_deduction",
          quantityDelta: -line.quantity,
          previousQty: inv.quantity,
          newQty,
          referenceId: receiptNum,
          note: params.paymentStatus === "unpaid" ? `Credit sale to ${params.customerName}` : `POS sale (${params.paymentMethod.toUpperCase()})`,
          performedByUid: params.attendantUid,
          performedByName: params.attendantName,
          createdAt: serverTimestamp()
        });
        if (params.locationId === "karatina-main") {
          tx.update(doc(db, "public_catalog", line.productId), {
            inStock: newQty > 0,
            updatedAt: serverTimestamp()
          });
        }
      }
      const salePayload = {
        id: saleId,
        receiptNumber: receiptNum,
        locationId: params.locationId,
        attendantUid: params.attendantUid,
        attendantName: params.attendantName,
        customerName: (params.customerName.trim() || "Walk-in Customer").slice(0, 100),
        customerPhone: params.customerPhone.trim().slice(0, 30),
        items: params.items,
        subtotal,
        discount: cleanDiscount,
        totalAmount,
        paymentMethod: params.paymentMethod,
        mpesaRef: (params.mpesaRef || "").trim().slice(0, 40),
        amountReceived: params.paymentMethod === "cash" ? Math.max(0, Number(params.amountReceived ?? totalAmount)) : 0,
        changeDue: params.paymentMethod === "cash" ? Math.max(0, Number(params.changeDue ?? 0)) : 0,
        paymentStatus: params.paymentStatus,
        orderStatus: "completed",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      };
      if (params.paymentStatus === "paid") {
        salePayload.settledByUid = params.attendantUid;
        salePayload.settledByName = params.attendantName;
        salePayload.paidAt = serverTimestamp();
      } else {
        salePayload.paidAt = null;
      }
      tx.set(doc(db, "sales", saleId), salePayload);
    });
    const createdSnap = await getDoc(doc(db, "sales", saleId));
    return createdSnap.data();
  } catch (error) {
    if (error instanceof Error && error.message.includes("Insufficient stock")) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `sales/${saleId}`);
  }
}
async function settleUnpaidSale(params) {
  if (activeStaffSessionToken) {
    const resp = await staffApiFetch(
      `/api/pos/sales/${encodeURIComponent(params.saleId)}/settle`,
      {
        method: "POST",
        body: JSON.stringify(params)
      }
    );
    staffWorkspaceListener?.(hydrateStaffWorkspace(resp.workspace));
    return;
  }
  try {
    await updateDoc(doc(db, "sales", params.saleId), {
      paymentStatus: "paid",
      paymentMethod: params.paymentMethod,
      mpesaRef: (params.mpesaRef || "").trim().slice(0, 40),
      amountReceived: params.paymentMethod === "cash" ? Math.max(0, Number(params.amountReceived ?? 0)) : 0,
      changeDue: params.paymentMethod === "cash" ? Math.max(0, Number(params.changeDue ?? 0)) : 0,
      settledByUid: params.settledByUid,
      settledByName: params.settledByName,
      paidAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `sales/${params.saleId}`);
  }
}
async function cancelWrongSale(params) {
  const reason = params.cancelReason.trim();
  if (reason.length < 3) {
    throw new Error("Please provide a clear cancellation reason (at least 3 characters).");
  }
  if (activeStaffSessionToken) {
    const resp = await staffApiFetch(
      `/api/pos/sales/${encodeURIComponent(params.sale.id)}/cancel`,
      {
        method: "POST",
        body: JSON.stringify({ cancelReason: reason })
      }
    );
    staffWorkspaceListener?.(hydrateStaffWorkspace(resp.workspace));
    return;
  }
  try {
    await runTransaction(db, async (tx) => {
      const saleRef = doc(db, "sales", params.sale.id);
      const saleSnap = await tx.get(saleRef);
      if (!saleSnap.exists()) {
        throw new Error("Sale order does not exist.");
      }
      const currentSale = saleSnap.data();
      if (currentSale.orderStatus === "cancelled") {
        throw new Error("This order has already been cancelled.");
      }
      const invSnaps = await Promise.all(
        currentSale.items.map((item) => tx.get(doc(db, "inventory", item.inventoryId)))
      );
      for (let idx = 0; idx < currentSale.items.length; idx++) {
        const snap = invSnaps[idx];
        const line = currentSale.items[idx];
        if (snap.exists()) {
          const inv = snap.data();
          const restoredQty = inv.quantity + line.quantity;
          tx.update(doc(db, "inventory", line.inventoryId), {
            quantity: restoredQty,
            updatedByUid: params.cancelledByUid,
            updatedAt: serverTimestamp()
          });
          const movId = makeId("mov");
          tx.set(doc(db, "stock_movements", movId), {
            id: movId,
            locationId: currentSale.locationId,
            productId: line.productId,
            productName: line.productName,
            type: "sale_cancellation_restock",
            quantityDelta: line.quantity,
            previousQty: inv.quantity,
            newQty: restoredQty,
            referenceId: currentSale.receiptNumber,
            note: `Cancelled sale restock: ${reason.slice(0, 160)}`,
            performedByUid: params.cancelledByUid,
            performedByName: params.cancelledByName,
            createdAt: serverTimestamp()
          });
          if (currentSale.locationId === "karatina-main") {
            tx.update(doc(db, "public_catalog", line.productId), {
              inStock: restoredQty > 0,
              updatedAt: serverTimestamp()
            });
          }
        }
      }
      tx.update(saleRef, {
        orderStatus: "cancelled",
        cancelledByUid: params.cancelledByUid,
        cancelledByName: params.cancelledByName,
        cancelReason: reason.slice(0, 240),
        cancelledAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes("already been cancelled")) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `sales/${params.sale.id}`);
  }
}
async function compressImageToDataUrl(blob) {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Selected file is not a supported image."));
      image.src = objectUrl;
    });
    const maxDim = 900;
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Browser canvas unavailable for image processing.");
    }
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL("image/jpeg", 0.84);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
async function uploadProductPhoto(source) {
  const headers = await getOwnerBearerHeader();
  if (!headers) {
    throw new Error("Owner authentication required to upload product photos.");
  }
  const dataUrl = await compressImageToDataUrl(source);
  const resp = await fetch("/api/products/photo", {
    method: "POST",
    headers,
    body: JSON.stringify({ dataUrl })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.photoUrl) {
    throw new Error(data.error || "Failed to upload product photo.");
  }
  return data.photoUrl;
}
async function createProductAndStock(params) {
  const productId = makeId("prod");
  const batch = writeBatch(db);
  const cleanPhotoUrl = params.photoUrl ? params.photoUrl.trim().slice(0, 300) : "";
  try {
    batch.set(doc(db, "products", productId), {
      id: productId,
      sku: params.sku.trim().slice(0, 40),
      barcode: params.barcode.trim().slice(0, 64),
      name: params.name.trim().slice(0, 120),
      category: params.category,
      brand: params.brand.trim().slice(0, 60),
      costPrice: Math.max(0, Number(params.costPrice)),
      sellingPrice: Math.max(0, Number(params.sellingPrice)),
      reorderLevel: Math.max(0, Math.floor(Number(params.reorderLevel))),
      unit: params.unit.trim().slice(0, 24) || "pcs",
      imageKey: "default",
      ...cleanPhotoUrl ? { photoUrl: cleanPhotoUrl } : {},
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    batch.set(doc(db, "public_catalog", productId), {
      id: productId,
      name: params.name.trim().slice(0, 120),
      category: params.category,
      brand: params.brand.trim().slice(0, 60),
      sellingPrice: Math.max(0, Number(params.sellingPrice)),
      imageKey: "default",
      ...cleanPhotoUrl ? { photoUrl: cleanPhotoUrl } : {},
      inStock: params.initialQuantity > 0,
      active: true,
      updatedAt: serverTimestamp()
    });
    for (const loc of params.locations) {
      const invId = `${loc.id}__${productId}`;
      const qty = loc.id === params.locationId ? Math.max(0, Math.floor(params.initialQuantity)) : 0;
      batch.set(doc(db, "inventory", invId), {
        id: invId,
        locationId: loc.id,
        productId,
        productName: params.name.trim().slice(0, 120),
        sku: params.sku.trim().slice(0, 40),
        barcode: params.barcode.trim().slice(0, 64),
        category: params.category,
        sellingPrice: Math.max(0, Number(params.sellingPrice)),
        quantity: qty,
        reorderLevel: Math.max(0, Math.floor(Number(params.reorderLevel))),
        ...cleanPhotoUrl ? { photoUrl: cleanPhotoUrl } : {},
        updatedByUid: params.ownerUid,
        updatedAt: serverTimestamp()
      });
      if (qty > 0) {
        const movId = makeId("mov");
        batch.set(doc(db, "stock_movements", movId), {
          id: movId,
          locationId: loc.id,
          productId,
          productName: params.name.trim().slice(0, 120),
          type: "stock_in",
          quantityDelta: qty,
          previousQty: 0,
          newQty: qty,
          referenceId: `INIT-${params.sku.trim()}`,
          note: "Initial product catalog registration",
          performedByUid: params.ownerUid,
          performedByName: params.ownerName,
          createdAt: serverTimestamp()
        });
      }
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `products/${productId}`);
  }
}
async function addStockToLocation(params) {
  const qtyAdd = Math.floor(params.quantityAdded);
  if (qtyAdd <= 0) throw new Error("Stock addition must be greater than zero.");
  try {
    await runTransaction(db, async (tx) => {
      const invRef = doc(db, "inventory", params.inventory.id);
      const snap = await tx.get(invRef);
      if (!snap.exists()) throw new Error("Inventory record not found.");
      const current = snap.data();
      const newQty = current.quantity + qtyAdd;
      tx.update(invRef, {
        quantity: newQty,
        updatedByUid: params.ownerUid,
        updatedAt: serverTimestamp()
      });
      const movId = makeId("mov");
      tx.set(doc(db, "stock_movements", movId), {
        id: movId,
        locationId: current.locationId,
        productId: current.productId,
        productName: current.productName,
        type: "stock_in",
        quantityDelta: qtyAdd,
        previousQty: current.quantity,
        newQty,
        referenceId: (params.referenceId.trim() || `RESTOCK-${Date.now().toString().slice(-5)}`).slice(0, 80),
        note: (params.note.trim() || "Supplier restock").slice(0, 240),
        performedByUid: params.ownerUid,
        performedByName: params.ownerName,
        createdAt: serverTimestamp()
      });
      if (current.locationId === "karatina-main") {
        tx.update(doc(db, "public_catalog", current.productId), {
          inStock: newQty > 0,
          updatedAt: serverTimestamp()
        });
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `inventory/${params.inventory.id}`);
  }
}
async function transferStockBetweenLocations(params) {
  const qty = Math.floor(params.quantity);
  if (qty <= 0) throw new Error("Transfer quantity must be greater than zero.");
  if (params.fromLocationId === params.toLocationId) {
    throw new Error("Source and destination branches must be different.");
  }
  const fromInvId = `${params.fromLocationId}__${params.product.id}`;
  const toInvId = `${params.toLocationId}__${params.product.id}`;
  const refCode = `XFER-${Date.now().toString().slice(-6)}`;
  try {
    await runTransaction(db, async (tx) => {
      const fromRef = doc(db, "inventory", fromInvId);
      const toRef = doc(db, "inventory", toInvId);
      const [fromSnap, toSnap] = await Promise.all([tx.get(fromRef), tx.get(toRef)]);
      if (!fromSnap.exists()) throw new Error("Source branch inventory record missing.");
      const fromInv = fromSnap.data();
      if (fromInv.quantity < qty) {
        throw new Error(`Insufficient stock in source branch (available: ${fromInv.quantity}).`);
      }
      const newFromQty = fromInv.quantity - qty;
      tx.update(fromRef, {
        quantity: newFromQty,
        updatedByUid: params.ownerUid,
        updatedAt: serverTimestamp()
      });
      const outMovId = makeId("mov");
      tx.set(doc(db, "stock_movements", outMovId), {
        id: outMovId,
        locationId: params.fromLocationId,
        productId: params.product.id,
        productName: params.product.name,
        type: "transfer_out",
        quantityDelta: -qty,
        previousQty: fromInv.quantity,
        newQty: newFromQty,
        referenceId: refCode,
        note: `Transferred to ${params.toLocationId}`,
        performedByUid: params.ownerUid,
        performedByName: params.ownerName,
        createdAt: serverTimestamp()
      });
      if (toSnap.exists()) {
        const toInv = toSnap.data();
        const newToQty = toInv.quantity + qty;
        tx.update(toRef, {
          quantity: newToQty,
          updatedByUid: params.ownerUid,
          updatedAt: serverTimestamp()
        });
        const inMovId = makeId("mov");
        tx.set(doc(db, "stock_movements", inMovId), {
          id: inMovId,
          locationId: params.toLocationId,
          productId: params.product.id,
          productName: params.product.name,
          type: "transfer_in",
          quantityDelta: qty,
          previousQty: toInv.quantity,
          newQty: newToQty,
          referenceId: refCode,
          note: `Received from ${params.fromLocationId}`,
          performedByUid: params.ownerUid,
          performedByName: params.ownerName,
          createdAt: serverTimestamp()
        });
      } else {
        tx.set(toRef, {
          id: toInvId,
          locationId: params.toLocationId,
          productId: params.product.id,
          productName: params.product.name,
          sku: params.product.sku,
          barcode: params.product.barcode,
          category: params.product.category,
          sellingPrice: params.product.sellingPrice,
          quantity: qty,
          reorderLevel: params.product.reorderLevel,
          ...params.product.photoUrl ? { photoUrl: params.product.photoUrl } : {},
          updatedByUid: params.ownerUid,
          updatedAt: serverTimestamp()
        });
        const inMovId = makeId("mov");
        tx.set(doc(db, "stock_movements", inMovId), {
          id: inMovId,
          locationId: params.toLocationId,
          productId: params.product.id,
          productName: params.product.name,
          type: "transfer_in",
          quantityDelta: qty,
          previousQty: 0,
          newQty: qty,
          referenceId: refCode,
          note: `Received from ${params.fromLocationId}`,
          performedByUid: params.ownerUid,
          performedByName: params.ownerName,
          createdAt: serverTimestamp()
        });
      }
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes("Insufficient stock")) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `inventory/${fromInvId}`);
  }
}
async function createRepairTicket(params) {
  if (activeStaffSessionToken) {
    const resp = await staffApiFetch(
      "/api/pos/repairs",
      {
        method: "POST",
        body: JSON.stringify(params)
      }
    );
    staffWorkspaceListener?.(hydrateStaffWorkspace(resp.workspace));
    return hydrateRecordTimestamps(resp.repair);
  }
  const repairId = makeId("rep");
  const ticketNumber = `REP-${(/* @__PURE__ */ new Date()).getFullYear()}-${Math.floor(1e3 + Math.random() * 9e3)}`;
  try {
    await setDoc(doc(db, "repairs", repairId), {
      id: repairId,
      ticketNumber,
      locationId: params.locationId,
      customerName: params.customerName.trim().slice(0, 100),
      customerPhone: params.customerPhone.trim().slice(0, 30),
      deviceBrand: params.deviceBrand.trim().slice(0, 60),
      deviceModel: params.deviceModel.trim().slice(0, 80),
      imeiOrSerial: params.imeiOrSerial.trim().slice(0, 64),
      issueDescription: params.issueDescription.trim().slice(0, 400),
      status: "received",
      assignedTechnicianUid: params.assignedTechnicianUid,
      assignedTechnicianName: params.assignedTechnicianName || "Unassigned",
      createdByUid: params.createdByUid,
      diagnosisNotes: "",
      partsUsed: [],
      estimatedCost: Math.max(0, Number(params.estimatedCost)),
      finalCost: Math.max(0, Number(params.estimatedCost)),
      paymentStatus: "unpaid",
      paymentMethod: "credit",
      mpesaRef: "",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    const snap = await getDoc(doc(db, "repairs", repairId));
    return snap.data();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `repairs/${repairId}`);
  }
}
async function updateRepairJob(params) {
  if (activeStaffSessionToken) {
    const resp = await staffApiFetch(
      `/api/pos/repairs/${encodeURIComponent(params.repairId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ updates: params.updates })
      }
    );
    staffWorkspaceListener?.(hydrateStaffWorkspace(resp.workspace));
    return;
  }
  try {
    await updateDoc(doc(db, "repairs", params.repairId), {
      ...params.updates,
      updatedAt: serverTimestamp()
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `repairs/${params.repairId}`);
  }
}
async function consumeRepairPart(params) {
  const qty = Math.floor(params.quantity);
  if (qty <= 0) throw new Error("Quantity must be greater than zero.");
  if (activeStaffSessionToken) {
    const resp = await staffApiFetch(
      `/api/pos/repairs/${encodeURIComponent(params.repair.id)}/parts`,
      {
        method: "POST",
        body: JSON.stringify({
          inventoryId: params.inventory.id,
          quantity: qty
        })
      }
    );
    staffWorkspaceListener?.(hydrateStaffWorkspace(resp.workspace));
    return;
  }
  try {
    await runTransaction(db, async (tx) => {
      const invRef = doc(db, "inventory", params.inventory.id);
      const repRef = doc(db, "repairs", params.repair.id);
      const [invSnap, repSnap] = await Promise.all([tx.get(invRef), tx.get(repRef)]);
      if (!invSnap.exists() || !repSnap.exists()) {
        throw new Error("Repair ticket or inventory item not found.");
      }
      const inv = invSnap.data();
      const rep = repSnap.data();
      if (inv.quantity < qty) {
        throw new Error(`Insufficient spare part stock (${inv.quantity} available).`);
      }
      const newQty = inv.quantity - qty;
      const newPart = {
        productId: inv.productId,
        inventoryId: inv.id,
        productName: inv.productName,
        quantity: qty,
        unitCost: inv.sellingPrice
      };
      const updatedParts = [...rep.partsUsed || [], newPart].slice(0, 20);
      const addedCost = inv.sellingPrice * qty;
      tx.update(invRef, {
        quantity: newQty,
        updatedByUid: params.staffUid,
        updatedAt: serverTimestamp()
      });
      tx.update(repRef, {
        partsUsed: updatedParts,
        finalCost: (rep.finalCost || 0) + addedCost,
        updatedAt: serverTimestamp()
      });
      const movId = makeId("mov");
      tx.set(doc(db, "stock_movements", movId), {
        id: movId,
        locationId: inv.locationId,
        productId: inv.productId,
        productName: inv.productName,
        type: "repair_part_usage",
        quantityDelta: -qty,
        previousQty: inv.quantity,
        newQty,
        referenceId: rep.ticketNumber,
        note: `Used on ${rep.deviceBrand} ${rep.deviceModel}`,
        performedByUid: params.staffUid,
        performedByName: params.staffName,
        createdAt: serverTimestamp()
      });
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes("Insufficient spare part")) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `repairs/${params.repair.id}`);
  }
}
async function createStaffCredentials(params) {
  const safeName = params.fullName.trim().slice(0, 100);
  if (safeName.length < 2) {
    throw new Error("Enter the staff member full name (at least 2 characters).");
  }
  if (params.password.length < 6 || params.password.length > 128) {
    throw new Error("Password must be between 6 and 128 characters.");
  }
  const { email: authEmail, username: cleanUsername } = normalizeStaffLoginToEmail(params.username);
  const safeSpecialty = params.specialty.trim().slice(0, 100);
  const existingDir = await getDoc(doc(db, "staff_directory", authEmail));
  if (existingDir.exists()) {
    throw new Error(`A staff account for "${cleanUsername}" already exists.`);
  }
  const secondaryAuth = getStaffCreatorAuth();
  let createdUid = "";
  let useTerminalPassword = false;
  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, authEmail, params.password);
    createdUid = cred.user.uid;
    await updateProfile(cred.user, { displayName: safeName });
  } catch (err) {
    const code = err?.code || "";
    if (code === "auth/operation-not-allowed") {
      useTerminalPassword = true;
    } else if (code === "auth/email-already-in-use") {
      throw new Error(
        `Login username "${cleanUsername}" is already registered. Choose another username.`
      );
    } else if (code === "auth/weak-password") {
      throw new Error("Password is too weak. Use at least 6 characters.");
    } else if (code === "auth/invalid-email") {
      throw new Error("Invalid login username or email format.");
    } else {
      throw new Error(err instanceof Error ? err.message : "Failed to create login credentials.");
    }
  } finally {
    await firebaseSignOut(secondaryAuth).catch(() => {
    });
  }
  if (useTerminalPassword) {
    const hashResp = await fetch("/api/staff-credentials/hash", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: params.password })
    });
    const hashJson = await hashResp.json().catch(() => ({}));
    if (!hashResp.ok || !hashJson.passwordHash) {
      throw new Error(hashJson.error || "Unable to secure staff password on server.");
    }
    const rosterId = makeId("staff");
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, "staff_directory", authEmail), {
        email: authEmail,
        username: cleanUsername,
        authMethod: "terminal_password",
        uid: rosterId,
        passwordHash: hashJson.passwordHash,
        fullName: safeName,
        role: params.role,
        locationId: params.locationId,
        specialty: safeSpecialty,
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      batch.set(doc(db, "staff_roster", rosterId), {
        uid: rosterId,
        displayName: safeName,
        role: params.role,
        locationId: params.locationId,
        specialty: safeSpecialty,
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      await batch.commit();
      await pushStaffSyncToServer({
        action: "upsert",
        directoryEntry: {
          email: authEmail,
          username: cleanUsername,
          authMethod: "terminal_password",
          uid: rosterId,
          passwordHash: hashJson.passwordHash,
          fullName: safeName,
          role: params.role,
          locationId: params.locationId,
          specialty: safeSpecialty,
          active: true
        },
        rosterMember: {
          uid: rosterId,
          displayName: safeName,
          role: params.role,
          locationId: params.locationId,
          specialty: safeSpecialty,
          active: true
        }
      });
      return {
        uid: rosterId,
        email: authEmail,
        username: cleanUsername,
        mode: "terminal_password"
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `staff_directory/${authEmail}`);
    }
  }
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, "staff_directory", authEmail), {
      email: authEmail,
      username: cleanUsername,
      authMethod: "password",
      uid: createdUid,
      fullName: safeName,
      role: params.role,
      locationId: params.locationId,
      specialty: safeSpecialty,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    batch.set(doc(db, "users", createdUid), {
      uid: createdUid,
      email: authEmail,
      displayName: safeName,
      role: params.role,
      locationId: params.locationId,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    batch.set(doc(db, "staff_roster", createdUid), {
      uid: createdUid,
      displayName: safeName,
      role: params.role,
      locationId: params.locationId,
      specialty: safeSpecialty,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    await batch.commit();
    return {
      uid: createdUid,
      email: authEmail,
      username: cleanUsername,
      mode: "password"
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `staff_directory/${authEmail}`);
  }
}
async function verifyTerminalStaffCredentials(params) {
  const { email: authEmail, username: cleanUsername } = normalizeStaffLoginToEmail(
    params.loginIdentifier
  );
  if (!params.password) {
    throw new Error("Enter your password.");
  }
  const entry = params.staffDirectory.find(
    (m) => m.email.toLowerCase() === authEmail || m.username && m.username.toLowerCase() === cleanUsername
  );
  if (!entry) {
    throw new Error("Invalid username or password. Check with Mr. Ndei for your login details.");
  }
  if (!entry.active) {
    throw new Error("This staff account is suspended. Contact Mr. Ndei.");
  }
  if (!entry.passwordHash) {
    throw new Error(
      "This account uses Google Sign-In or does not have a Shop Terminal password set."
    );
  }
  const resp = await fetch("/api/staff-credentials/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      password: params.password,
      passwordHash: entry.passwordHash
    })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || "Could not verify staff credentials.");
  }
  if (!data.valid) {
    throw new Error("Invalid username or password. Check with Mr. Ndei for your login details.");
  }
  return {
    uid: entry.uid || entry.email,
    email: entry.email,
    displayName: entry.fullName,
    role: entry.role,
    locationId: entry.locationId || "karatina-main",
    active: true
  };
}
async function toggleStaffMemberActive(member) {
  const emailKey = member.email.trim().toLowerCase();
  if (emailKey === "ndurumwangi254@gmail.com") {
    throw new Error("Primary shop owner account cannot be suspended.");
  }
  const nextActive = !member.active;
  try {
    await updateDoc(doc(db, "staff_directory", emailKey), {
      active: nextActive,
      updatedAt: serverTimestamp()
    });
    let targetUid = member.uid || "";
    if (!targetUid) {
      const usersQ = query(collection(db, "users"), where("email", "==", emailKey), limit(1));
      const userSnaps = await getDocs(usersQ);
      if (!userSnaps.empty) {
        targetUid = userSnaps.docs[0].id;
      }
    }
    if (targetUid) {
      const userRef = doc(db, "users", targetUid);
      if ((await getDoc(userRef)).exists()) {
        await updateDoc(userRef, {
          active: nextActive,
          updatedAt: serverTimestamp()
        });
      }
      const rosterRef = doc(db, "staff_roster", targetUid);
      if ((await getDoc(rosterRef)).exists()) {
        await updateDoc(rosterRef, {
          active: nextActive,
          updatedAt: serverTimestamp()
        });
      }
    }
    return nextActive;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `staff_directory/${emailKey}`);
  } finally {
    await pushStaffSyncToServer({
      action: "toggle_active",
      email: emailKey,
      active: nextActive
    });
  }
}
async function updateOrUpgradeStaffPassword(params) {
  if (params.newPassword.length < 6 || params.newPassword.length > 128) {
    throw new Error("Password must be between 6 and 128 characters.");
  }
  const emailKey = params.member.email.trim().toLowerCase();
  if (emailKey === "ndurumwangi254@gmail.com") {
    throw new Error("Primary shop owner uses verified Google Sign-In.");
  }
  if (params.member.authMethod === "terminal_password") {
    const secondaryAuth = getStaffCreatorAuth();
    let createdUid = "";
    try {
      const cred = await createUserWithEmailAndPassword(
        secondaryAuth,
        emailKey,
        params.newPassword
      );
      createdUid = cred.user.uid;
      await updateProfile(cred.user, { displayName: params.member.fullName });
    } catch (err) {
      const code = err?.code || "";
      if (code !== "auth/operation-not-allowed" && code !== "auth/email-already-in-use") {
        throw new Error(err instanceof Error ? err.message : "Failed to upgrade login.");
      }
    } finally {
      await firebaseSignOut(secondaryAuth).catch(() => {
      });
    }
    if (createdUid) {
      const batch = writeBatch(db);
      batch.update(doc(db, "staff_directory", emailKey), {
        authMethod: "password",
        uid: createdUid,
        passwordHash: deleteField(),
        updatedAt: serverTimestamp()
      });
      batch.set(doc(db, "users", createdUid), {
        uid: createdUid,
        email: emailKey,
        displayName: params.member.fullName,
        role: params.member.role,
        locationId: params.member.locationId,
        active: params.member.active,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      batch.set(doc(db, "staff_roster", createdUid), {
        uid: createdUid,
        displayName: params.member.fullName,
        role: params.member.role,
        locationId: params.member.locationId,
        specialty: params.member.specialty || "",
        active: params.member.active,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      if (params.member.uid && params.member.uid !== createdUid) {
        batch.delete(doc(db, "staff_roster", params.member.uid));
      }
      await batch.commit();
      return "password";
    }
  }
  const hashResp = await fetch("/api/staff-credentials/hash", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: params.newPassword })
  });
  const hashJson = await hashResp.json().catch(() => ({}));
  if (!hashResp.ok || !hashJson.passwordHash) {
    throw new Error(hashJson.error || "Unable to hash updated password.");
  }
  await updateDoc(doc(db, "staff_directory", emailKey), {
    authMethod: "terminal_password",
    passwordHash: hashJson.passwordHash,
    updatedAt: serverTimestamp()
  });
  await pushStaffSyncToServer({
    action: "update_password",
    email: emailKey,
    passwordHash: hashJson.passwordHash
  });
  return "terminal_password";
}
async function removeStaffMember(member) {
  const emailKey = member.email.trim().toLowerCase();
  if (emailKey === "ndurumwangi254@gmail.com") {
    throw new Error("Primary shop owner account cannot be removed.");
  }
  try {
    await deleteDoc(doc(db, "staff_directory", emailKey));
    if (member.uid) {
      const userRef = doc(db, "users", member.uid);
      if ((await getDoc(userRef)).exists()) {
        await updateDoc(userRef, {
          active: false,
          updatedAt: serverTimestamp()
        });
      }
      const rosterRef = doc(db, "staff_roster", member.uid);
      if ((await getDoc(rosterRef)).exists()) {
        await deleteDoc(rosterRef);
      }
    }
    await pushStaffSyncToServer({
      action: "remove",
      email: emailKey
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `staff_directory/${emailKey}`);
  }
}
async function upsertStaffDirectoryMember(params) {
  const emailKey = params.email.trim().toLowerCase();
  if (!emailKey.includes("@")) throw new Error("Enter a valid email address.");
  try {
    const dirRef = doc(db, "staff_directory", emailKey);
    const snap = await getDoc(dirRef);
    if (snap.exists()) {
      await updateDoc(dirRef, {
        fullName: params.fullName.trim().slice(0, 100),
        role: params.role,
        locationId: params.locationId,
        specialty: params.specialty.trim().slice(0, 100),
        active: params.active,
        updatedAt: serverTimestamp()
      });
    } else {
      await setDoc(dirRef, {
        email: emailKey,
        authMethod: "google",
        fullName: params.fullName.trim().slice(0, 100),
        role: params.role,
        locationId: params.locationId,
        specialty: params.specialty.trim().slice(0, 100),
        active: params.active,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }
    const usersQ = query(collection(db, "users"), where("email", "==", emailKey), limit(1));
    const userSnaps = await getDocs(usersQ);
    if (!userSnaps.empty) {
      const userDoc = userSnaps.docs[0];
      await updateDoc(userDoc.ref, {
        role: params.role,
        locationId: params.locationId,
        active: params.active,
        updatedAt: serverTimestamp()
      });
      await updateDoc(doc(db, "staff_roster", userDoc.id), {
        role: params.role,
        locationId: params.locationId,
        specialty: params.specialty.trim().slice(0, 100),
        active: params.active,
        updatedAt: serverTimestamp()
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `staff_directory/${emailKey}`);
  }
}
async function createStoreLocation(params) {
  const locId = makeId("loc");
  try {
    await setDoc(doc(db, "locations", locId), {
      id: locId,
      name: params.name.trim().slice(0, 100),
      town: params.town.trim().slice(0, 80),
      address: params.address.trim().slice(0, 160),
      phone: params.phone.trim().slice(0, 30),
      hours: params.hours.trim().slice(0, 80),
      isPrimary: false,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `locations/${locId}`);
  }
}
async function getOperatorAuthHeaders() {
  if (activeStaffSessionToken) {
    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${activeStaffSessionToken}`
    };
  }
  const ownerHeaders = await getOwnerBearerHeader();
  if (ownerHeaders) {
    return ownerHeaders;
  }
  throw new Error("Sign in as a shop attendant or owner to connect M-Pesa payments.");
}
async function fetchMpesaIntegrationStatus() {
  const headers = await getOperatorAuthHeaders();
  const resp = await fetch("/api/mpesa/status", { headers });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || "Unable to check M-Pesa connection status.");
  }
  return data;
}
async function initiateMpesaStkPush(params) {
  const headers = await getOperatorAuthHeaders();
  const resp = await fetch("/api/mpesa/stk-push", {
    method: "POST",
    headers,
    body: JSON.stringify(params)
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error(data.error || "Unable to send M-Pesa prompt.");
    err.code = data.code;
    throw err;
  }
  return data;
}
async function checkMpesaStkStatus(checkoutRequestId) {
  const headers = await getOperatorAuthHeaders();
  const resp = await fetch(`/api/mpesa/stk-status/${encodeURIComponent(checkoutRequestId)}`, {
    headers
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || "Unable to check M-Pesa payment status.");
  }
  return data;
}
async function fetchPortalPinStatus() {
  const resp = await fetch("/api/portal-pin/status", { cache: "no-store" });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || "Unable to check Staff Portal lock status.");
  }
  return { enabled: Boolean(data.enabled) };
}
async function verifyPortalPin(pin) {
  const resp = await fetch("/api/portal-pin/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pin })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || "Incorrect Staff Portal PIN. Please try again.");
  }
  return {
    unlocked: Boolean(data.unlocked),
    enabled: data.enabled !== false,
    unlockToken: data.unlockToken || null
  };
}
async function fetchPortalPinConfig() {
  const headers = await getOwnerBearerHeader();
  if (!headers) {
    throw new Error("Owner Google sign-in required.");
  }
  const resp = await fetch("/api/portal-pin/config", { headers, cache: "no-store" });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || "Unable to load Staff Portal PIN settings.");
  }
  return {
    enabled: Boolean(data.enabled),
    updatedAt: Number(data.updatedAt || 0)
  };
}
async function updatePortalPinConfig(params) {
  const headers = await getOwnerBearerHeader();
  if (!headers) {
    throw new Error("Owner Google sign-in required.");
  }
  const resp = await fetch("/api/portal-pin/config", {
    method: "POST",
    headers,
    body: JSON.stringify(params.clear ? { clear: true } : { pin: params.pin })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || "Unable to update Staff Portal PIN.");
  }
  return {
    enabled: Boolean(data.enabled),
    updatedAt: Number(data.updatedAt || 0)
  };
}
export {
  STAFF_LOGIN_DOMAIN,
  addStockToLocation,
  cancelWrongSale,
  checkMpesaStkStatus,
  consumeRepairPart,
  createProductAndStock,
  createRepairTicket,
  createStaffCredentials,
  createStoreLocation,
  dispensePosSale,
  fetchDirectStaffWorkspace,
  fetchMpesaIntegrationStatus,
  fetchPortalPinConfig,
  fetchPortalPinStatus,
  formatKES,
  getActiveStaffSessionToken,
  hydrateStaffWorkspace,
  initiateMpesaStkPush,
  loginDirectStaff,
  makeId,
  normalizeStaffLoginToEmail,
  removeStaffMember,
  replayPendingSyncToFirestore,
  setActiveStaffSessionToken,
  settleUnpaidSale,
  syncSignedInUserProfile,
  syncSnapshotToServer,
  toggleStaffMemberActive,
  transferStockBetweenLocations,
  updateOrUpgradeStaffPassword,
  updatePortalPinConfig,
  updateRepairJob,
  uploadProductPhoto,
  upsertStaffDirectoryMember,
  verifyPortalPin,
  verifyTerminalStaffCredentials
};
