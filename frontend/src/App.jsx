/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut
} from "firebase/auth";
import { collection, limit, onSnapshot, query, where } from "firebase/firestore";
import { Eye, EyeOff, KeyRound, Lock, LogOut, Shield, Store, Users } from "lucide-react";
import { AttendantDashboard } from "./components/AttendantDashboard";
import { AuthPortal } from "./components/AuthPortal";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { LandingPage } from "./components/LandingPage";
import { OwnerDashboard } from "./components/OwnerDashboard";
import { PortalPinModal } from "./components/PortalPinModal";
import { TechnicianDashboard } from "./components/TechnicianDashboard";
import {
  auth,
  db,
  formatFirebaseAuthError,
  googleAuthProvider,
  handleFirestoreError,
  OperationType
} from "./lib/firebase";
import {
  fetchDirectStaffWorkspace,
  fetchPortalPinStatus,
  loginDirectStaff,
  normalizeStaffLoginToEmail,
  replayPendingSyncToFirestore,
  setActiveStaffSessionToken,
  syncSignedInUserProfile,
  syncSnapshotToServer,
  verifyTerminalStaffCredentials
} from "./lib/posService";
import { ensureInitialStoreSeed } from "./lib/seedData";
function sortByCreatedDesc(items) {
  return [...items].sort((a, b) => {
    const aMs = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
    const bMs = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
    return bMs - aMs;
  });
}
const TERMINAL_LOCK_KEY = "ndei_terminal_locked";
const TERMINAL_OPERATOR_KEY = "ndei_terminal_operator";
const PORTAL_UNLOCK_KEY = "ndei_portal_unlock_token";
function PosApplication() {
  const [view, setView] = useState("landing");
  const [selectedPortal, setSelectedPortal] = useState("owner");
  const [activeWorkspaceRole, setActiveWorkspaceRole] = useState("owner");
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [authError, setAuthError] = useState(null);
  const [accessDenied, setAccessDenied] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [directStaffToken, setDirectStaffToken] = useState(null);
  const [directStaffProfile, setDirectStaffProfile] = useState(null);
  const [terminalLocked, setTerminalLocked] = useState(() => {
    try {
      return sessionStorage.getItem(TERMINAL_LOCK_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [activeStaffOperator, setActiveStaffOperator] = useState(() => {
    try {
      const raw = sessionStorage.getItem(TERMINAL_OPERATOR_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.displayName && parsed.role && parsed.active) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  });
  const [terminalUsername, setTerminalUsername] = useState("");
  const [terminalPassword, setTerminalPassword] = useState("");
  const [showTerminalPassword, setShowTerminalPassword] = useState(false);
  const [terminalBusy, setTerminalBusy] = useState(false);
  const [terminalError, setTerminalError] = useState(null);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [portalUnlocked, setPortalUnlocked] = useState(false);
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  }, [view]);
  const lockStaffPortal = useCallback(() => {
    setPortalUnlocked(false);
    setPinModalOpen(false);
    try {
      sessionStorage.removeItem(PORTAL_UNLOCK_KEY);
    } catch {
    }
  }, []);
  const handleBackToStorefront = useCallback(() => {
    lockStaffPortal();
    setView("landing");
  }, [lockStaffPortal]);
  useEffect(() => {
    if (view === "landing") {
      setPortalUnlocked(false);
      try {
        sessionStorage.removeItem(PORTAL_UNLOCK_KEY);
      } catch {
      }
    }
  }, [view]);
  useEffect(() => {
    try {
      if (terminalLocked) {
        sessionStorage.setItem(TERMINAL_LOCK_KEY, "1");
      } else {
        sessionStorage.removeItem(TERMINAL_LOCK_KEY);
      }
      if (activeStaffOperator) {
        sessionStorage.setItem(TERMINAL_OPERATOR_KEY, JSON.stringify(activeStaffOperator));
      } else {
        sessionStorage.removeItem(TERMINAL_OPERATOR_KEY);
      }
    } catch {
    }
  }, [terminalLocked, activeStaffOperator]);
  const [locations, setLocations] = useState([]);
  const [products, setProducts] = useState([]);
  const [inventory, setInventory] = useState([]);
  const [movements, setMovements] = useState([]);
  const [sales, setSales] = useState([]);
  const [repairs, setRepairs] = useState([]);
  const [staffDirectory, setStaffDirectory] = useState([]);
  const [staffRoster, setStaffRoster] = useState([]);
  const [staffDirectoryLoaded, setStaffDirectoryLoaded] = useState(false);
  const pendingReplayedRef = useRef(false);
  const applyDirectWorkspace = useCallback((ws) => {
    setDirectStaffProfile(ws.profile);
    setLocations(ws.locations || []);
    setProducts(ws.products || []);
    setInventory(ws.inventory || []);
    setSales(sortByCreatedDesc(ws.sales || []));
    setRepairs(sortByCreatedDesc(ws.repairs || []));
    setStaffRoster(ws.staffRoster || []);
  }, []);
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthError(null);
      setAccessDenied(false);
      pendingReplayedRef.current = false;
      if (!user) {
        setProfile(null);
        setActiveStaffOperator(null);
        setTerminalLocked(false);
        setStaffDirectoryLoaded(false);
        setAuthReady(true);
        setAuthLoading(false);
        return;
      }
      setAuthLoading(true);
      try {
        const synced = await syncSignedInUserProfile(
          user.uid,
          user.email || "",
          user.displayName || user.email?.split("@")[0] || "Staff Member"
        );
        if (!synced || !synced.active) {
          setProfile(null);
          setAccessDenied(true);
        } else {
          setDirectStaffToken(null);
          setDirectStaffProfile(null);
          setActiveStaffSessionToken(null, null);
          setProfile(synced);
          if (synced.role === "owner") {
            await ensureInitialStoreSeed(synced.uid, synced.displayName);
            setActiveWorkspaceRole(selectedPortal);
          } else {
            setActiveWorkspaceRole(synced.role);
          }
          if (viewRef.current !== "landing") {
            setView("workspace");
          }
        }
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : "Unable to verify staff profile.");
      } finally {
        setAuthReady(true);
        setAuthLoading(false);
      }
    });
    return () => unsubscribe();
  }, [selectedPortal]);
  useEffect(() => {
    if (!authReady || !profile || !profile.active || directStaffToken) return;
    const unsubscribers = [];
    unsubscribers.push(
      onSnapshot(
        query(collection(db, "locations"), limit(25)),
        (snap) => setLocations(snap.docs.map((d) => d.data())),
        (err) => handleFirestoreError(err, OperationType.LIST, "locations")
      )
    );
    unsubscribers.push(
      onSnapshot(
        query(collection(db, "inventory"), limit(150)),
        (snap) => setInventory(snap.docs.map((d) => d.data())),
        (err) => handleFirestoreError(err, OperationType.LIST, "inventory")
      )
    );
    unsubscribers.push(
      onSnapshot(
        query(collection(db, "staff_roster"), limit(50)),
        (snap) => setStaffRoster(snap.docs.map((d) => d.data())),
        (err) => handleFirestoreError(err, OperationType.LIST, "staff_roster")
      )
    );
    unsubscribers.push(
      onSnapshot(
        query(collection(db, "products"), limit(150)),
        (snap) => setProducts(snap.docs.map((d) => d.data())),
        (err) => handleFirestoreError(err, OperationType.LIST, "products")
      )
    );
    if (profile.role === "owner" || profile.role === "attendant") {
      unsubscribers.push(
        onSnapshot(
          query(collection(db, "sales"), limit(150)),
          (snap) => setSales(sortByCreatedDesc(snap.docs.map((d) => d.data()))),
          (err) => handleFirestoreError(err, OperationType.LIST, "sales")
        )
      );
      unsubscribers.push(
        onSnapshot(
          query(collection(db, "repairs"), limit(150)),
          (snap) => setRepairs(sortByCreatedDesc(snap.docs.map((d) => d.data()))),
          (err) => handleFirestoreError(err, OperationType.LIST, "repairs")
        )
      );
    } else if (profile.role === "technician") {
      unsubscribers.push(
        onSnapshot(
          query(
            collection(db, "repairs"),
            where("assignedTechnicianUid", "in", [profile.uid, ""]),
            limit(100)
          ),
          (snap) => setRepairs(sortByCreatedDesc(snap.docs.map((d) => d.data()))),
          (err) => handleFirestoreError(err, OperationType.LIST, "repairs")
        )
      );
    }
    if (profile.role === "owner") {
      unsubscribers.push(
        onSnapshot(
          query(collection(db, "stock_movements"), limit(100)),
          (snap) => setMovements(sortByCreatedDesc(snap.docs.map((d) => d.data()))),
          (err) => handleFirestoreError(err, OperationType.LIST, "stock_movements")
        )
      );
      unsubscribers.push(
        onSnapshot(
          query(collection(db, "staff_directory"), limit(50)),
          (snap) => {
            setStaffDirectory(snap.docs.map((d) => d.data()));
            setStaffDirectoryLoaded(true);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, "staff_directory")
        )
      );
    }
    return () => {
      unsubscribers.forEach((unsub) => unsub());
    };
  }, [authReady, profile, directStaffToken]);
  useEffect(() => {
    if (!profile || profile.role !== "owner" || !staffDirectoryLoaded || directStaffToken) {
      return;
    }
    const timer = window.setTimeout(async () => {
      if (!pendingReplayedRef.current) {
        pendingReplayedRef.current = true;
        await replayPendingSyncToFirestore().catch(() => {
        });
      }
      await syncSnapshotToServer({
        locations,
        products,
        inventory,
        sales,
        repairs,
        movements,
        staffRoster,
        staffDirectory
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [
    profile,
    staffDirectoryLoaded,
    directStaffToken,
    locations,
    products,
    inventory,
    sales,
    repairs,
    movements,
    staffRoster,
    staffDirectory
  ]);
  useEffect(() => {
    if (!directStaffToken) return;
    const intervalId = window.setInterval(async () => {
      try {
        const ws = await fetchDirectStaffWorkspace();
        applyDirectWorkspace(ws);
      } catch (err) {
        setDirectStaffToken(null);
        setDirectStaffProfile(null);
        setActiveStaffSessionToken(null, null);
        setAuthError(
          err instanceof Error ? err.message : "Staff session expired or suspended. Please sign in again."
        );
        setView("auth");
      }
    }, 8e3);
    return () => window.clearInterval(intervalId);
  }, [directStaffToken, applyDirectWorkspace]);
  useEffect(() => {
    if (!activeStaffOperator || !staffDirectoryLoaded) return;
    const match = staffDirectory.find(
      (m) => m.email.toLowerCase() === activeStaffOperator.email.toLowerCase()
    );
    if (!match || !match.active) {
      setActiveStaffOperator(null);
      setTerminalLocked(true);
      setTerminalError("This staff account was suspended or removed by Mr. Ndei.");
    }
  }, [activeStaffOperator, staffDirectory, staffDirectoryLoaded]);
  const technicians = useMemo(
    () => staffRoster.filter(
      (m) => m.active && (m.role === "technician" || m.role === "owner")
    ),
    [staffRoster]
  );
  const handleGoogleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err, "Google sign-in cancelled."));
    }
  };
  const handlePasswordSignIn = async (loginIdentifier, password) => {
    setAuthError(null);
    try {
      const res = await loginDirectStaff(loginIdentifier, password);
      setActiveStaffSessionToken(res.token, applyDirectWorkspace);
      setDirectStaffToken(res.token);
      applyDirectWorkspace(res.workspace);
      setTerminalLocked(false);
      setActiveStaffOperator(null);
      setActiveWorkspaceRole(res.workspace.profile.role);
      setView("workspace");
      return;
    } catch (directErr) {
      const errObj = directErr;
      const code = errObj.code || "";
      if ((code === "store_not_synced" || code === "no_terminal_password") && profile?.role === "owner" && staffDirectoryLoaded) {
        try {
          const operator = await verifyTerminalStaffCredentials({
            loginIdentifier,
            password,
            staffDirectory
          });
          setTerminalLocked(true);
          setActiveStaffOperator(operator);
          setView("workspace");
          return;
        } catch (verifyErr) {
          setAuthError(
            verifyErr instanceof Error ? verifyErr.message : "Invalid username or password."
          );
          return;
        }
      }
      if (code === "no_terminal_password") {
        try {
          const { email } = normalizeStaffLoginToEmail(loginIdentifier);
          await signInWithEmailAndPassword(auth, email, password);
          return;
        } catch (fbErr) {
          const fbCode = fbErr?.code || "";
          if (fbCode === "auth/invalid-credential" || fbCode === "auth/wrong-password" || fbCode === "auth/user-not-found") {
            setAuthError(
              "Invalid username or password. Check with Mr. Ndei for your login details."
            );
            return;
          }
          setAuthError(errObj.message);
          return;
        }
      }
      setAuthError(errObj.message || "Invalid username or password.");
    }
  };
  const handleTerminalOperatorSignIn = async (e) => {
    e.preventDefault();
    setTerminalError(null);
    setTerminalBusy(true);
    try {
      const operator = await verifyTerminalStaffCredentials({
        loginIdentifier: terminalUsername,
        password: terminalPassword,
        staffDirectory
      });
      setActiveStaffOperator(operator);
      setTerminalLocked(true);
      setTerminalUsername("");
      setTerminalPassword("");
    } catch (err) {
      setTerminalError(err instanceof Error ? err.message : "Invalid username or password.");
    } finally {
      setTerminalBusy(false);
    }
  };
  const handleUnlockOwnerOversight = async () => {
    setTerminalError(null);
    setTerminalBusy(true);
    try {
      const result = await signInWithPopup(auth, googleAuthProvider);
      const signedEmail = (result.user.email || "").trim().toLowerCase();
      const isPrimaryOwner = signedEmail === "ndurumwangi254@gmail.com";
      const dirEntry = staffDirectory.find((m) => m.email.toLowerCase() === signedEmail);
      if (isPrimaryOwner || dirEntry && dirEntry.active && dirEntry.role === "owner") {
        setTerminalLocked(false);
        setActiveStaffOperator(null);
        setActiveWorkspaceRole("owner");
      } else {
        setTerminalError("Only Mr. Ndei or an authorized co-owner can unlock Owner Oversight.");
      }
    } catch (err) {
      setTerminalError(formatFirebaseAuthError(err, "Owner verification cancelled."));
    } finally {
      setTerminalBusy(false);
    }
  };
  const handleSignOut = async () => {
    setDirectStaffToken(null);
    setDirectStaffProfile(null);
    setActiveStaffSessionToken(null, null);
    setActiveStaffOperator(null);
    setTerminalLocked(false);
    setAccessDenied(false);
    lockStaffPortal();
    if (firebaseUser) {
      await signOut(auth);
    }
    setProfile(null);
    setView("landing");
  };
  const handleOpenStaffPortal = async () => {
    const nextView = activeSessionProfile ? "workspace" : "auth";
    if (portalUnlocked) {
      setView(nextView);
      return;
    }
    try {
      const status = await fetchPortalPinStatus();
      if (status.enabled) {
        setPinModalOpen(true);
      } else {
        setView(nextView);
      }
    } catch {
      setPinModalOpen(true);
    }
  };
  const handlePortalUnlocked = (unlockToken) => {
    setPinModalOpen(false);
    setPortalUnlocked(true);
    try {
      sessionStorage.setItem(PORTAL_UNLOCK_KEY, unlockToken || "1");
    } catch {
    }
    setAuthError(null);
    setView(activeSessionProfile ? "workspace" : "auth");
  };
  const activeSessionProfile = directStaffProfile || profile;
  if (view === "landing") {
    return <>
        <LandingPage onOpenStaffPortal={() => void handleOpenStaffPortal()} />
        <PortalPinModal
      open={pinModalOpen}
      onClose={() => setPinModalOpen(false)}
      onUnlocked={handlePortalUnlocked}
    />
      </>;
  }
  if (view === "auth" || !activeSessionProfile) {
    return <AuthPortal
      selectedPortal={selectedPortal}
      onSelectPortal={setSelectedPortal}
      onGoogleSignIn={handleGoogleSignIn}
      onPasswordSignIn={handlePasswordSignIn}
      onBackToStorefront={handleBackToStorefront}
      onSignOut={handleSignOut}
      authLoading={authLoading}
      authError={authError}
      signedInEmail={firebaseUser?.email || null}
      profile={profile}
      accessDenied={accessDenied}
    />;
  }
  if (!directStaffProfile && terminalLocked && !activeStaffOperator) {
    return <div className="min-h-screen bg-[#F8F8F6] text-[#111315] flex flex-col">
        <header className="border-b border-neutral-200 bg-white">
          <div className="max-w-[1120px] mx-auto px-6 h-16 flex items-center justify-between gap-6">
            <button
      type="button"
      onClick={handleBackToStorefront}
      className="inline-flex items-center gap-2 text-sm font-medium text-neutral-600 hover:text-[#111315]"
    >
              <Store className="w-4 h-4" />
              Storefront
            </button>
            <span className="font-display text-base font-bold tracking-tight text-[#111315]">
              Ndei Mobile · Shop Staff Terminal
            </span>
            <button
      type="button"
      onClick={handleSignOut}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-700 border border-neutral-200 rounded-lg hover:bg-neutral-50"
    >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </header>

        <main className="flex-1 max-w-[520px] w-full mx-auto px-6 py-12 flex items-center justify-center">
          <div className="w-full bg-white border border-neutral-200 rounded-xl p-8 space-y-6">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-[#0F766E]/10 flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5 text-[#0F766E]" />
              </div>
              <div>
                <h1 className="font-display text-lg font-bold text-[#111315]">
                  Staff &amp; Technician Sign-In
                </h1>
                <p className="text-xs text-neutral-500">
                  Enter the username and password created by Mr. Ndei.
                </p>
              </div>
            </div>

            {terminalError && <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                {terminalError}
              </div>}

            <form onSubmit={handleTerminalOperatorSignIn} className="space-y-4">
              <div>
                <label
      htmlFor="terminal-staff-username"
      className="block text-xs font-medium text-neutral-700 mb-1"
    >
                  Username or Email
                </label>
                <input
      id="terminal-staff-username"
      type="text"
      required
      autoComplete="username"
      value={terminalUsername}
      onChange={(e) => setTerminalUsername(e.target.value)}
      placeholder="e.g. grace.pos or david.tech"
      className="w-full px-3.5 py-2.5 text-sm font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
    />
              </div>

              <div>
                <label
      htmlFor="terminal-staff-password"
      className="block text-xs font-medium text-neutral-700 mb-1"
    >
                  Password
                </label>
                <div className="relative">
                  <input
      id="terminal-staff-password"
      type={showTerminalPassword ? "text" : "password"}
      required
      autoComplete="current-password"
      value={terminalPassword}
      onChange={(e) => setTerminalPassword(e.target.value)}
      placeholder="Enter staff password"
      className="w-full pl-3.5 pr-10 py-2.5 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
    />
                  <button
      type="button"
      onClick={() => setShowTerminalPassword((s) => !s)}
      className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700"
      aria-label={showTerminalPassword ? "Hide password" : "Show password"}
    >
                    {showTerminalPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
      type="submit"
      disabled={terminalBusy || !staffDirectoryLoaded}
      className="w-full py-3 px-5 rounded-lg bg-[#0F766E] text-white text-sm font-medium hover:bg-[#0D625B] disabled:opacity-60 transition-colors"
    >
                {terminalBusy ? "Signing in..." : "Sign In to Assigned Dashboard"}
              </button>
            </form>

            <div className="border-t border-neutral-100 pt-4 flex flex-wrap items-center justify-between gap-3">
              <span className="text-[11px] text-neutral-500">
                Owner Oversight locked for counter security.
              </span>
              <button
      type="button"
      disabled={terminalBusy}
      onClick={handleUnlockOwnerOversight}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-700 bg-neutral-100 rounded-lg hover:bg-neutral-200 whitespace-nowrap"
    >
                <Shield className="w-3.5 h-3.5" />
                Unlock Owner (Google)
              </button>
            </div>
          </div>
        </main>
      </div>;
  }
  const effectiveProfile = directStaffProfile ? directStaffProfile : activeStaffOperator && profile ? {
    ...profile,
    displayName: activeStaffOperator.displayName,
    role: activeStaffOperator.role,
    locationId: activeStaffOperator.locationId
  } : activeSessionProfile;
  const isOwnerSession = !directStaffProfile && profile?.role === "owner" && !activeStaffOperator;
  const displayedRole = isOwnerSession ? activeWorkspaceRole : effectiveProfile.role;
  return <div className="min-h-screen bg-[#F8F8F6] text-[#111315] flex flex-col">
      {
    /* Workspace Top Bar */
  }
      <header className="sticky top-0 z-30 bg-white border-b border-neutral-200">
        <div className="max-w-[1400px] mx-auto px-3 sm:px-6 py-2.5 sm:py-0 min-h-16 sm:h-16 flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-3 gap-y-2 sm:gap-6">
          <div className="flex items-center gap-3 sm:gap-4 min-w-0">
            <span className="font-display text-base font-bold tracking-tight text-[#111315] whitespace-nowrap shrink-0">
              Ndei Mobile
            </span>
            <span className="text-neutral-300 hidden sm:inline" aria-hidden="true">
              /
            </span>
            <span className="text-xs font-medium text-neutral-600 hidden sm:inline truncate">
              {displayedRole === "owner" ? "Owner Oversight" : displayedRole === "attendant" ? "Shop Attendant POS" : "Technician Repair Bench"}
            </span>
          </div>

          {isOwnerSession && <div className="hidden md:flex items-center gap-1 p-1 bg-neutral-100 rounded-lg">
              {[
    { role: "owner", label: "Owner Oversight" },
    { role: "attendant", label: "POS Counter" },
    { role: "technician", label: "Repair Bench" }
  ].map((item) => <button
    key={item.role}
    type="button"
    onClick={() => setActiveWorkspaceRole(item.role)}
    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${activeWorkspaceRole === item.role ? "bg-white text-[#111315] shadow-xs" : "text-neutral-600 hover:text-[#111315]"}`}
  >
                  {item.label}
                </button>)}
            </div>}

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 sm:gap-3 w-full sm:w-auto sm:shrink-0">
            <div className="text-right hidden sm:block">
              <p className="text-xs font-semibold text-[#111315]">
                {effectiveProfile.displayName}
              </p>
              <p className="text-[11px] text-[#0F766E] capitalize">{effectiveProfile.role}</p>
            </div>

            {isOwnerSession && <button
    type="button"
    onClick={() => {
      setTerminalError(null);
      setTerminalUsername("");
      setTerminalPassword("");
      setActiveStaffOperator(null);
      setTerminalLocked(true);
    }}
    className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#0D625B] whitespace-nowrap"
  >
                <Users className="w-3.5 h-3.5 shrink-0" />
                Staff Login Screen
              </button>}

            {activeStaffOperator && !directStaffProfile && <button
    type="button"
    onClick={() => {
      setTerminalError(null);
      setTerminalUsername("");
      setTerminalPassword("");
      setActiveStaffOperator(null);
      setTerminalLocked(true);
    }}
    className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-white bg-[#111315] rounded-lg hover:bg-neutral-800 whitespace-nowrap"
  >
                <Lock className="w-3.5 h-3.5 shrink-0" />
                Switch Staff
              </button>}

            <button
    type="button"
    onClick={handleBackToStorefront}
    className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-neutral-700 bg-neutral-100 rounded-lg hover:bg-neutral-200 whitespace-nowrap"
  >
              <Store className="w-3.5 h-3.5 shrink-0" />
              Storefront
            </button>
            <button
    type="button"
    onClick={handleSignOut}
    className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-neutral-700 border border-neutral-200 rounded-lg hover:bg-neutral-50 whitespace-nowrap"
  >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      {
    /* Mobile Workspace Role Switcher for Owner */
  }
      {isOwnerSession && <div className="md:hidden bg-white border-b border-neutral-200 px-3 sm:px-6 py-2 flex flex-wrap items-center gap-1.5">
          {[
    { role: "owner", label: "Owner" },
    { role: "attendant", label: "POS Counter" },
    { role: "technician", label: "Repair Bench" }
  ].map((item) => <button
    key={item.role}
    type="button"
    onClick={() => setActiveWorkspaceRole(item.role)}
    className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${activeWorkspaceRole === item.role ? "bg-[#111315] text-white" : "text-neutral-600 bg-neutral-100"}`}
  >
              {item.label}
            </button>)}
        </div>}

      <main className="flex-1 max-w-[1400px] w-full mx-auto px-3 sm:px-6 py-4 sm:py-6">
        {displayedRole === "owner" && <OwnerDashboard
    profile={effectiveProfile}
    locations={locations}
    products={products}
    inventory={inventory}
    movements={movements}
    sales={sales}
    repairs={repairs}
    staffDirectory={staffDirectory}
    technicians={technicians}
    onOpenStaffLoginScreen={() => {
      setTerminalError(null);
      setTerminalUsername("");
      setTerminalPassword("");
      setActiveStaffOperator(null);
      setTerminalLocked(true);
    }}
  />}

        {displayedRole === "attendant" && <AttendantDashboard
    profile={effectiveProfile}
    locations={locations}
    inventory={inventory}
    sales={sales}
    repairs={repairs}
    technicians={technicians}
  />}

        {displayedRole === "technician" && <TechnicianDashboard
    profile={effectiveProfile}
    locations={locations}
    repairs={repairs}
    inventory={inventory}
  />}
      </main>
    </div>;
}
function App() {
  return <ErrorBoundary>
      <PosApplication />
    </ErrorBoundary>;
}
export {
  App as default
};
