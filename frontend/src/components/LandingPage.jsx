import { useEffect, useState } from "react";
import { collection, getDocs, limit, query, where } from "firebase/firestore";
import { ArrowRight, MapPin, Phone, Clock, ShieldCheck, Smartphone, Wrench } from "lucide-react";
import { db } from "../lib/firebase";
import { formatKES } from "../lib/posService";
import { INITIAL_PRODUCTS } from "../lib/seedData";
const IMAGE_MAP = {
  charger: "/src/assets/images/product_fast_charger_1796588156299.jpg",
  powerbank: "/src/assets/images/product_power_bank_1796588156364.jpg",
  earbuds: "/src/assets/images/product_wireless_earbuds_1796588157407.jpg",
  protection: "/src/assets/images/product_phone_protection_1796588157142.jpg",
  repair: "/src/assets/images/repair_workshop_bench_1796588156065.jpg",
  default: "/src/assets/images/hero_ndei_shop_1796588156111.jpg"
};
const FALLBACK_CATALOG = INITIAL_PRODUCTS.filter(
  (p) => p.category !== "Spare Parts"
).map((p) => ({
  id: p.id,
  name: p.name,
  category: p.category,
  brand: p.brand,
  sellingPrice: p.sellingPrice,
  imageKey: p.imageKey,
  inStock: p.karatinaQty > 0,
  active: true
}));
const FALLBACK_LOCATIONS = [
  {
    id: "karatina-main",
    name: "Karatina Town \u2014 Main Shop",
    town: "Karatina Town, Nyeri",
    address: "Commercial Street, Opposite Karatina Main Stage, Nyeri County",
    phone: "+254 712 480 254",
    hours: "Mon\u2013Sat 8:00 AM \u2013 7:30 PM",
    isPrimary: true,
    active: true
  },
  {
    id: "nyeri-branch",
    name: "Nyeri Town \u2014 Express Kiosk",
    town: "Nyeri Town",
    address: "Kimathi Way Arcade, Ground Floor, Nyeri",
    phone: "+254 722 910 254",
    hours: "Mon\u2013Sat 8:30 AM \u2013 7:00 PM",
    isPrimary: false,
    active: true
  }
];
const LandingPage = ({ onOpenStaffPortal }) => {
  const [catalog, setCatalog] = useState(FALLBACK_CATALOG);
  const [locations, setLocations] = useState(FALLBACK_LOCATIONS);
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [failedImages, setFailedImages] = useState({});
  useEffect(() => {
    let active = true;
    async function loadStorefront() {
      try {
        const [catSnap, locSnap] = await Promise.all([
          getDocs(query(collection(db, "public_catalog"), where("active", "==", true), limit(24))),
          getDocs(query(collection(db, "locations"), where("active", "==", true), limit(10)))
        ]);
        if (!active) return;
        if (!catSnap.empty) {
          const items = catSnap.docs.map((d) => d.data()).filter((item) => item.category !== "Spare Parts");
          if (items.length > 0) setCatalog(items);
        }
        if (!locSnap.empty) {
          const locs = locSnap.docs.map((d) => d.data());
          if (locs.length > 0) setLocations(locs);
        }
      } catch {
      }
    }
    loadStorefront();
    return () => {
      active = false;
    };
  }, []);
  const categories = ["All", ...Array.from(new Set(catalog.map((c) => c.category)))];
  const visibleCatalog = selectedCategory === "All" ? catalog.slice(0, 6) : catalog.filter((item) => item.category === selectedCategory).slice(0, 6);
  const markImgFailed = (key) => {
    setFailedImages((prev) => ({ ...prev, [key]: true }));
  };
  return <div className="min-h-screen bg-[#F8F8F6] text-[#111315]">
      {
    /* Strict 3-Zone Top Bar Contract */
  }
      <header className="sticky top-0 z-30 bg-[#F8F8F6]/95 backdrop-blur-sm border-b border-neutral-200">
        <div className="max-w-[1280px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
    href="#top"
    className="font-display text-lg font-bold tracking-tight text-[#111315] whitespace-nowrap shrink-0"
  >
            Ndei Mobile
          </a>

          <nav className="hidden md:flex items-center gap-8 text-sm font-medium text-neutral-600">
            <a
    href="#accessories"
    className="hover:text-[#111315] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
  >
              Accessories
            </a>
            <a
    href="#repairs"
    className="hover:text-[#111315] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
  >
              Repairs
            </a>
            <a
    href="#location"
    className="hover:text-[#111315] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
  >
              Karatina Shop
            </a>
            <a
    href="#contact"
    className="hover:text-[#111315] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
  >
              Contact
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
    type="button"
    onClick={onOpenStaffPortal}
    className="px-4 py-2 text-sm font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#0D625B] transition-colors whitespace-nowrap shrink-0"
  >
              Staff Portal
            </button>
          </div>
        </div>
      </header>

      {
    /* Hero Split Section */
  }
      <main id="top">
        <section className="max-w-[1280px] mx-auto px-6 pt-12 pb-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-between py-2">
              <div>
                <p className="text-xs font-medium tracking-wide text-[#0F766E] mb-4">
                  Karatina Town · Nyeri County · Commercial Street
                </p>
                <h1 className="font-display text-[clamp(2.25rem,4vw,3.5rem)] font-bold tracking-tight leading-[1.08] text-[#111315] [text-wrap:balance] mb-6">
                  Genuine Mobile Accessories & Precision Phone Repairs
                </h1>
                <p className="text-base text-neutral-600 leading-relaxed max-w-xl mb-8">
                  Serving Karatina Town and Nyeri County with verified fast chargers, durable phone
                  protection, wireless audio, and same-day smartphone repair by certified bench
                  technicians.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <a
    href="#accessories"
    className="inline-flex items-center gap-2 px-6 py-3 text-sm font-medium text-white bg-[#111315] rounded-lg hover:bg-neutral-800 transition-colors whitespace-nowrap shrink-0"
  >
                  Browse Accessories
                  <ArrowRight className="w-4 h-4" />
                </a>
                <button
    type="button"
    onClick={onOpenStaffPortal}
    className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium text-[#111315] bg-white border border-neutral-200 rounded-lg hover:bg-neutral-50 transition-colors whitespace-nowrap shrink-0"
  >
                  POS & Repair Login
                </button>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="relative h-full min-h-[340px] lg:min-h-[420px] rounded-xl overflow-hidden border border-neutral-200 bg-neutral-900">
                {!failedImages.hero ? <img
    src="/src/assets/images/hero_ndei_shop_1796588156111.jpg"
    alt="Ndei Mobile Accessories store interior and repair studio in Karatina Town"
    referrerPolicy="no-referrer"
    onError={() => markImgFailed("hero")}
    className="w-full h-full object-cover"
  /> : <div className="w-full h-full flex flex-col items-center justify-center p-8 text-neutral-300 bg-gradient-to-br from-neutral-900 to-neutral-800">
                    <Smartphone className="w-12 h-12 mb-3 text-[#0F766E]" />
                    <p className="font-display text-lg font-semibold">Ndei Mobile Accessories</p>
                  </div>}
                <div className="absolute inset-x-0 bottom-0 p-6 bg-gradient-to-t from-black/80 via-black/40 to-transparent text-white">
                  <p className="text-xs text-neutral-200 mb-1">
                    Opposite Karatina Main Stage · Open Mon–Sat
                  </p>
                  <p className="font-display text-base font-semibold">
                    In-store counter sales, M-Pesa checkout & live repair diagnostics
                  </p>
                </div>
              </div>
            </div>
          </div>

          {
    /* Full-width 4-Column Store Facts Strip below Hero */
  }
          <div className="mt-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-neutral-200 bg-white rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-neutral-200">
            <div className="p-5">
              <p className="text-xs text-neutral-500 mb-1">Location</p>
              <p className="font-display text-sm font-semibold text-[#111315]">
                Commercial St, Karatina Town
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs text-neutral-500 mb-1">Same-Day Service</p>
              <p className="font-display text-sm font-semibold text-[#111315]">
                Screens, Batteries & Ports
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs text-neutral-500 mb-1">Authorized Stock</p>
              <p className="font-display text-sm font-semibold text-[#111315]">
                Anker · Oraimo · JBL · Spigen
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs text-neutral-500 mb-1">Checkout & Warranty</p>
              <p className="font-display text-sm font-semibold text-[#111315]">
                Printed Receipts & M-Pesa
              </p>
            </div>
          </div>
        </section>

        {
    /* Accessories Collection Grid */
  }
        <section id="accessories" className="max-w-[1280px] mx-auto px-6 py-16 border-t border-neutral-200">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10">
            <div>
              <p className="text-xs font-medium text-[#0F766E] mb-2">Featured Accessories</p>
              <h2 className="font-display text-2xl md:text-3xl font-bold tracking-tight text-[#111315]">
                In-Stock Counter Catalog
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-1 p-1 bg-neutral-200/70 rounded-lg">
              {categories.map((cat) => <button
    key={cat}
    type="button"
    onClick={() => setSelectedCategory(cat)}
    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${selectedCategory === cat ? "bg-white text-[#111315] shadow-xs" : "text-neutral-600 hover:text-[#111315]"}`}
  >
                  {cat}
                </button>)}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-7">
            {visibleCatalog.map((item) => {
    const imgSrc = item.photoUrl || IMAGE_MAP[item.imageKey || "default"] || IMAGE_MAP.default;
    const imgKey = `cat_${item.id}`;
    return <article
      key={item.id}
      className="bg-white border border-neutral-200 rounded-xl overflow-hidden flex flex-col transition-transform duration-150 hover:-translate-y-0.5"
    >
                  <div className="aspect-[4/3] bg-neutral-100 overflow-hidden">
                    {!failedImages[imgKey] ? <img
      src={imgSrc}
      alt={item.name}
      referrerPolicy="no-referrer"
      onError={() => markImgFailed(imgKey)}
      className="w-full h-full object-cover"
    /> : <div className="w-full h-full flex flex-col items-center justify-center p-6 text-neutral-500 bg-neutral-100">
                        <Smartphone className="w-8 h-8 mb-2" />
                        <span className="text-xs font-medium">{item.brand}</span>
                      </div>}
                  </div>
                  <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2 text-xs text-neutral-500 mb-1.5">
                        <span>{item.brand}</span>
                        <span aria-hidden="true">·</span>
                        <span>{item.category}</span>
                      </div>
                      <h3 className="font-display text-base font-semibold text-[#111315] leading-snug">
                        {item.name}
                      </h3>
                    </div>
                    <div className="flex items-center justify-between pt-3 border-t border-neutral-100">
                      <span className="font-mono text-base font-semibold text-[#111315] tabular-nums">
                        {formatKES(item.sellingPrice)}
                      </span>
                      <span
      className={`text-xs font-medium ${item.inStock ? "text-[#0F766E]" : "text-amber-700"}`}
    >
                        {item.inStock ? "In Stock \xB7 Karatina" : "Restocking Soon"}
                      </span>
                    </div>
                  </div>
                </article>;
  })}
          </div>
        </section>

        {
    /* Precision Mobile Repair Workshop */
  }
        <section id="repairs" className="max-w-[1280px] mx-auto px-6 py-16 border-t border-neutral-200">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
            <div className="lg:col-span-6">
              <div className="h-full min-h-[320px] rounded-xl overflow-hidden border border-neutral-200 bg-neutral-900">
                {!failedImages.repair ? <img
    src="/src/assets/images/repair_workshop_bench_1796588156065.jpg"
    alt="Technician repair workbench at Ndei Mobile Accessories Karatina"
    referrerPolicy="no-referrer"
    onError={() => markImgFailed("repair")}
    className="w-full h-full object-cover"
  /> : <div className="w-full h-full flex flex-col items-center justify-center p-8 text-neutral-300">
                    <Wrench className="w-10 h-10 mb-3 text-[#0F766E]" />
                    <p className="font-display text-base font-semibold">Precision Repair Lab</p>
                  </div>}
              </div>
            </div>

            <div className="lg:col-span-6 flex flex-col justify-between">
              <div>
                <p className="text-xs font-medium text-[#0F766E] mb-2">Repair Workshop</p>
                <h2 className="font-display text-2xl md:text-3xl font-bold tracking-tight text-[#111315] mb-4">
                  Tracked Smartphone Repairs with Genuine Parts
                </h2>
                <p className="text-sm text-neutral-600 leading-relaxed mb-8">
                  Every device checked in at our Karatina counter receives a printed repair job
                  ticket, technician assignment, transparent KES estimate, and live status updates
                  from intake through final testing.
                </p>
              </div>

              <div className="divide-y divide-neutral-200 border-t border-b border-neutral-200">
                <div className="py-4 flex items-start justify-between gap-4">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-[#111315]">
                      01. OLED & LCD Display Replacement
                    </h3>
                    <p className="text-xs text-neutral-600 mt-1">
                      iPhone, Samsung Galaxy, Tecno, Infinix, and Xiaomi original-grade screens.
                    </p>
                  </div>
                  <span className="font-mono text-xs text-neutral-500 whitespace-nowrap shrink-0">
                    45–90 mins
                  </span>
                </div>
                <div className="py-4 flex items-start justify-between gap-4">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-[#111315]">
                      02. Charging Port & Micro-Soldering
                    </h3>
                    <p className="text-xs text-neutral-600 mt-1">
                      Type-C sub-board replacement, charging IC repair, and water-damage recovery.
                    </p>
                  </div>
                  <span className="font-mono text-xs text-neutral-500 whitespace-nowrap shrink-0">
                    Same day
                  </span>
                </div>
                <div className="py-4 flex items-start justify-between gap-4">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-[#111315]">
                      03. High-Capacity Battery Swaps
                    </h3>
                    <p className="text-xs text-neutral-600 mt-1">
                      Zero-cycle tested replacement cells with full charging curve verification.
                    </p>
                  </div>
                  <span className="font-mono text-xs text-neutral-500 whitespace-nowrap shrink-0">
                    30 mins
                  </span>
                </div>
                <div className="py-4 flex items-start justify-between gap-4">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-[#111315]">
                      04. Software & Carrier Diagnostics
                    </h3>
                    <p className="text-xs text-neutral-600 mt-1">
                      Firmware flashing, boot-loop recovery, and secure customer data backup.
                    </p>
                  </div>
                  <span className="font-mono text-xs text-neutral-500 whitespace-nowrap shrink-0">
                    1–2 hours
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {
    /* Karatina Location & Branches */
  }
        <section id="location" className="max-w-[1280px] mx-auto px-6 py-16 border-t border-neutral-200">
          <div className="mb-10">
            <p className="text-xs font-medium text-[#0F766E] mb-2">Visit Us in Nyeri County</p>
            <h2 className="font-display text-2xl md:text-3xl font-bold tracking-tight text-[#111315]">
              Karatina Main Store & Regional Branches
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {locations.map((loc) => <div
    key={loc.id}
    className="bg-white border border-neutral-200 rounded-xl p-6 flex flex-col justify-between gap-5"
  >
                <div>
                  <div className="flex items-center justify-between gap-3 mb-2">
                    <h3 className="font-display text-lg font-semibold text-[#111315]">
                      {loc.name}
                    </h3>
                    <span className="text-xs font-medium text-[#0F766E] whitespace-nowrap">
                      {loc.isPrimary ? "Flagship Store" : "Branch Kiosk"}
                    </span>
                  </div>
                  <p className="text-sm text-neutral-600">{loc.address}</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 border-t border-neutral-100 text-xs text-neutral-600">
                  <div className="flex items-center gap-2">
                    <Phone className="w-4 h-4 text-neutral-400 shrink-0" />
                    <span className="font-mono tabular-nums">{loc.phone}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-neutral-400 shrink-0" />
                    <span>{loc.hours}</span>
                  </div>
                  <div className="flex items-center gap-2 sm:col-span-2">
                    <MapPin className="w-4 h-4 text-neutral-400 shrink-0" />
                    <span>{loc.town}</span>
                  </div>
                </div>
              </div>)}
          </div>
        </section>
      </main>

      {
    /* Quiet Footer */
  }
      <footer id="contact" className="border-t border-neutral-200 bg-white">
        <div className="max-w-[1280px] mx-auto px-6 py-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div>
            <p className="font-display text-base font-bold text-[#111315]">
              Ndei Mobile Accessories
            </p>
            <p className="text-xs text-neutral-500 mt-1">
              Commercial Street, Karatina Town, Nyeri County · Tel: +254 712 480 254
            </p>
          </div>
          <div className="flex items-center gap-6 text-xs text-neutral-600">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#0F766E]" />
              Genuine Accessories & 30-Day Repair Warranty
            </span>
            <button
    type="button"
    onClick={onOpenStaffPortal}
    className="font-medium text-[#111315] hover:underline underline-offset-4 whitespace-nowrap"
  >
              Staff & Owner Sign In
            </button>
          </div>
        </div>
      </footer>
    </div>;
};
export {
  LandingPage
};
