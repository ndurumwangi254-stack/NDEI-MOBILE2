import { collection, doc, getDocs, limit, query, serverTimestamp, writeBatch } from "firebase/firestore";
import { db, handleFirestoreError, OperationType } from "./firebase";
const INITIAL_PRODUCTS = [
  {
    id: "prod_gan65",
    sku: "NMA-CHG-001",
    barcode: "6941234500011",
    name: "Anker 65W GaN Dual USB-C Fast Charger + Cable",
    category: "Chargers & Cables",
    brand: "Anker",
    costPrice: 2400,
    sellingPrice: 3800,
    reorderLevel: 5,
    unit: "pcs",
    imageKey: "charger",
    karatinaQty: 18,
    nyeriQty: 8
  },
  {
    id: "prod_pb20k",
    sku: "NMA-PWB-002",
    barcode: "6941234500028",
    name: "Oraimo 20,000mAh MagSafe & PD Power Bank",
    category: "Power Banks",
    brand: "Oraimo",
    costPrice: 2800,
    sellingPrice: 4500,
    reorderLevel: 4,
    unit: "pcs",
    imageKey: "powerbank",
    karatinaQty: 14,
    nyeriQty: 6
  },
  {
    id: "prod_anc_buds",
    sku: "NMA-AUD-003",
    barcode: "6941234500035",
    name: "JBL Tune 230NC Wireless Earbuds",
    category: "Audio & Earbuds",
    brand: "JBL",
    costPrice: 4200,
    sellingPrice: 6500,
    reorderLevel: 3,
    unit: "pcs",
    imageKey: "earbuds",
    karatinaQty: 11,
    nyeriQty: 5
  },
  {
    id: "prod_aramid_kit",
    sku: "NMA-PRT-004",
    barcode: "6941234500042",
    name: "Aramid Fiber Case & Sapphire 9H Glass Kit",
    category: "Cases & Protection",
    brand: "Spigen",
    costPrice: 900,
    sellingPrice: 1850,
    reorderLevel: 10,
    unit: "kit",
    imageKey: "protection",
    karatinaQty: 28,
    nyeriQty: 15
  },
  {
    id: "prod_sam45w",
    sku: "NMA-CHG-005",
    barcode: "6941234500059",
    name: "Samsung Super Fast 45W Type-C Adapter",
    category: "Chargers & Cables",
    brand: "Samsung",
    costPrice: 1450,
    sellingPrice: 2500,
    reorderLevel: 6,
    unit: "pcs",
    imageKey: "charger",
    karatinaQty: 16,
    nyeriQty: 9
  },
  {
    id: "prod_oled_ip13",
    sku: "NMA-PRT-101",
    barcode: "6941234500066",
    name: "iPhone 13 / 14 OLED Display Assembly (OEM)",
    category: "Spare Parts",
    brand: "OEM Grade-A",
    costPrice: 7500,
    sellingPrice: 11500,
    reorderLevel: 3,
    unit: "unit",
    imageKey: "repair",
    karatinaQty: 5,
    nyeriQty: 2
  },
  {
    id: "prod_usb_board",
    sku: "NMA-PRT-102",
    barcode: "6941234500073",
    name: "Tecno Camon / Spark Type-C Charging Sub-Board",
    category: "Spare Parts",
    brand: "Tecno OEM",
    costPrice: 650,
    sellingPrice: 1400,
    reorderLevel: 6,
    unit: "unit",
    imageKey: "repair",
    karatinaQty: 12,
    nyeriQty: 4
  },
  {
    id: "prod_sd128",
    sku: "NMA-GAD-008",
    barcode: "6941234500080",
    name: "SanDisk Ultra 128GB High-Speed MicroSD",
    category: "Smart Gadgets",
    brand: "SanDisk",
    costPrice: 1100,
    sellingPrice: 1950,
    reorderLevel: 8,
    unit: "pcs",
    imageKey: "default",
    karatinaQty: 22,
    nyeriQty: 10
  }
];
let seedingPromise = null;
async function ensureInitialStoreSeed(ownerUid, ownerName) {
  if (seedingPromise) return seedingPromise;
  seedingPromise = (async () => {
    try {
      const locCheck = await getDocs(query(collection(db, "locations"), limit(1)));
      const invCheck = await getDocs(query(collection(db, "inventory"), limit(1)));
      if (!locCheck.empty && !invCheck.empty) {
        return;
      }
      const batch1 = writeBatch(db);
      batch1.set(doc(db, "locations", "karatina-main"), {
        id: "karatina-main",
        name: "Karatina Town \u2014 Main Shop",
        town: "Karatina Town, Nyeri",
        address: "Commercial Street, Opposite Karatina Main Stage, Nyeri County",
        phone: "+254 712 480 254",
        hours: "Mon\u2013Sat 8:00 AM \u2013 7:30 PM",
        isPrimary: true,
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      batch1.set(doc(db, "locations", "nyeri-branch"), {
        id: "nyeri-branch",
        name: "Nyeri Town \u2014 Express Kiosk",
        town: "Nyeri Town",
        address: "Kimathi Way Arcade, Ground Floor, Nyeri",
        phone: "+254 722 910 254",
        hours: "Mon\u2013Sat 8:30 AM \u2013 7:00 PM",
        isPrimary: false,
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      batch1.set(doc(db, "staff_directory", "ndurumwangi254@gmail.com"), {
        email: "ndurumwangi254@gmail.com",
        fullName: "Mr. Ndei",
        role: "owner",
        locationId: "karatina-main",
        specialty: "Owner & Multi-Branch Oversight",
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      for (const p of INITIAL_PRODUCTS) {
        batch1.set(doc(db, "products", p.id), {
          id: p.id,
          sku: p.sku,
          barcode: p.barcode,
          name: p.name,
          category: p.category,
          brand: p.brand,
          costPrice: p.costPrice,
          sellingPrice: p.sellingPrice,
          reorderLevel: p.reorderLevel,
          unit: p.unit,
          imageKey: p.imageKey,
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        batch1.set(doc(db, "public_catalog", p.id), {
          id: p.id,
          name: p.name,
          category: p.category,
          brand: p.brand,
          sellingPrice: p.sellingPrice,
          imageKey: p.imageKey,
          inStock: p.karatinaQty > 0,
          active: true,
          updatedAt: serverTimestamp()
        });
      }
      await batch1.commit();
      const batch2 = writeBatch(db);
      for (const p of INITIAL_PRODUCTS) {
        batch2.set(doc(db, "inventory", `karatina-main__${p.id}`), {
          id: `karatina-main__${p.id}`,
          locationId: "karatina-main",
          productId: p.id,
          productName: p.name,
          sku: p.sku,
          barcode: p.barcode,
          category: p.category,
          sellingPrice: p.sellingPrice,
          quantity: p.karatinaQty,
          reorderLevel: p.reorderLevel,
          updatedByUid: ownerUid,
          updatedAt: serverTimestamp()
        });
        batch2.set(doc(db, "inventory", `nyeri-branch__${p.id}`), {
          id: `nyeri-branch__${p.id}`,
          locationId: "nyeri-branch",
          productId: p.id,
          productName: p.name,
          sku: p.sku,
          barcode: p.barcode,
          category: p.category,
          sellingPrice: p.sellingPrice,
          quantity: p.nyeriQty,
          reorderLevel: p.reorderLevel,
          updatedByUid: ownerUid,
          updatedAt: serverTimestamp()
        });
      }
      batch2.set(doc(db, "repairs", "rep_seed_1"), {
        id: "rep_seed_1",
        ticketNumber: "REP-2026-1041",
        locationId: "karatina-main",
        customerName: "Grace Wanjiku",
        customerPhone: "0712 345 678",
        deviceBrand: "Apple",
        deviceModel: "iPhone 13",
        imeiOrSerial: "358492019482711",
        issueDescription: "Cracked OLED display and weak battery health (71%)",
        status: "in_repair",
        assignedTechnicianUid: "",
        assignedTechnicianName: "Unassigned Queue",
        createdByUid: ownerUid,
        diagnosisNotes: "FaceID flex intact; ready for OEM OLED swap.",
        partsUsed: [],
        estimatedCost: 12500,
        finalCost: 12500,
        paymentStatus: "unpaid",
        paymentMethod: "credit",
        mpesaRef: "",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      batch2.set(doc(db, "repairs", "rep_seed_2"), {
        id: "rep_seed_2",
        ticketNumber: "REP-2026-1042",
        locationId: "karatina-main",
        customerName: "Samuel Mwangi",
        customerPhone: "0723 891 402",
        deviceBrand: "Samsung",
        deviceModel: "Galaxy A54 5G",
        imeiOrSerial: "352910482719304",
        issueDescription: "Phone not fast-charging; loose USB-C port",
        status: "received",
        assignedTechnicianUid: "",
        assignedTechnicianName: "Unassigned Queue",
        createdByUid: ownerUid,
        diagnosisNotes: "",
        partsUsed: [],
        estimatedCost: 2200,
        finalCost: 2200,
        paymentStatus: "unpaid",
        paymentMethod: "credit",
        mpesaRef: "",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      batch2.set(doc(db, "stock_movements", "mov_seed_init"), {
        id: "mov_seed_init",
        locationId: "karatina-main",
        productId: "prod_gan65",
        productName: "Anker 65W GaN Dual USB-C Fast Charger + Cable",
        type: "stock_in",
        quantityDelta: 18,
        previousQty: 0,
        newQty: 18,
        referenceId: "OPENING-STOCK-2026",
        note: "Initial Karatina Town storefront inventory sync",
        performedByUid: ownerUid,
        performedByName: ownerName,
        createdAt: serverTimestamp()
      });
      await batch2.commit();
    } catch (error) {
      seedingPromise = null;
      handleFirestoreError(error, OperationType.WRITE, "seed/initial");
    }
  })();
  return seedingPromise;
}
export {
  INITIAL_PRODUCTS,
  ensureInitialStoreSeed
};
