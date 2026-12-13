import { useEffect, useState } from "react";
import {
  ArrowLeft,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Shield,
  ShoppingBag,
  Smartphone,
  Wrench
} from "lucide-react";
const PORTAL_META = {
  owner: {
    title: "Owner Oversight \u2014 Mr. Ndei",
    subtitle: "Multi-branch revenue analytics, stock additions, staff roles & audit oversight.",
    icon: <Shield className="w-5 h-5 text-[#0F766E]" />,
    responsibilities: [
      "Real-time Karatina & Nyeri sales & profit dashboards",
      "New SKU registration, supplier restocks & branch transfers",
      "Create staff & technician logins, cancelled order & credit oversight"
    ]
  },
  attendant: {
    title: "Shop Attendant \u2014 POS Counter",
    subtitle: "Counter checkout, receipt printing, repair intake & unpaid order tracking.",
    icon: <ShoppingBag className="w-5 h-5 text-[#0F766E]" />,
    responsibilities: [
      "Fast product search & multi-item counter checkout",
      "80mm thermal receipt printing & M-Pesa / cash change calculation",
      "Unpaid credit settlement, wrong-sale cancellation & repair intake"
    ]
  },
  technician: {
    title: "Technician \u2014 Repair Bench",
    subtitle: "Assigned phone repair tickets, diagnostics, spare parts & job completion.",
    icon: <Wrench className="w-5 h-5 text-[#0F766E]" />,
    responsibilities: [
      "View assigned jobs or claim incoming devices from queue",
      "Log diagnostic notes & deduct spare parts from branch stock",
      "Update repair status to Ready for Pickup & print job tickets"
    ]
  }
};
const AuthPortal = ({
  selectedPortal,
  onSelectPortal,
  onGoogleSignIn,
  onPasswordSignIn,
  onBackToStorefront,
  onSignOut,
  authLoading,
  authError,
  signedInEmail,
  profile,
  accessDenied
}) => {
  const [signingIn, setSigningIn] = useState(false);
  const [authMode, setAuthMode] = useState(
    selectedPortal === "owner" ? "google" : "credentials"
  );
  const [loginIdentifier, setLoginIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  useEffect(() => {
    setAuthMode(selectedPortal === "owner" ? "google" : "credentials");
  }, [selectedPortal]);
  const handleGoogleClick = async () => {
    setSigningIn(true);
    try {
      await onGoogleSignIn();
    } finally {
      setSigningIn(false);
    }
  };
  const handleCredentialsSubmit = async (e) => {
    e.preventDefault();
    setSigningIn(true);
    try {
      await onPasswordSignIn(loginIdentifier, password);
    } finally {
      setSigningIn(false);
    }
  };
  const activeMeta = PORTAL_META[selectedPortal];
  const portalLabel = selectedPortal === "owner" ? "Owner Dashboard" : selectedPortal === "attendant" ? "POS Counter" : "Repair Bench";
  return <div className="min-h-screen bg-[#F8F8F6] text-[#111315] flex flex-col">
      <header className="border-b border-neutral-200 bg-white">
        <div className="max-w-[1120px] mx-auto px-6 h-16 flex items-center justify-between gap-6">
          <button
    type="button"
    onClick={onBackToStorefront}
    className="inline-flex items-center gap-2 text-sm font-medium text-neutral-600 hover:text-[#111315] transition-colors whitespace-nowrap"
  >
            <ArrowLeft className="w-4 h-4" />
            Storefront
          </button>
          <span className="font-display text-base font-bold tracking-tight text-[#111315]">
            Ndei Mobile · Staff &amp; Owner Portal
          </span>
          <div className="w-20" />
        </div>
      </header>

      <main className="flex-1 max-w-[1120px] w-full mx-auto px-6 py-12 flex items-center justify-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {
    /* Role Selector Tabs */
  }
          <div className="lg:col-span-5 space-y-3">
            <p className="text-xs font-medium text-[#0F766E] mb-1">
              Karatina Town &amp; Nyeri Operations
            </p>
            <h1 className="font-display text-2xl font-bold tracking-tight text-[#111315] mb-4">
              Select Workspace Portal
            </h1>

            {["owner", "attendant", "technician"].map((role) => {
    const item = PORTAL_META[role];
    const isSelected = selectedPortal === role;
    return <button
      key={role}
      type="button"
      onClick={() => onSelectPortal(role)}
      className={`w-full text-left p-4 rounded-xl border transition-colors ${isSelected ? "bg-white border-[#0F766E] ring-1 ring-[#0F766E]" : "bg-white border-neutral-200 hover:border-neutral-300"}`}
    >
                  <div className="flex items-center gap-3 mb-1">
                    {item.icon}
                    <span className="font-display text-sm font-semibold text-[#111315]">
                      {item.title}
                    </span>
                  </div>
                  <p className="text-xs text-neutral-600 leading-relaxed pl-8">{item.subtitle}</p>
                </button>;
  })}
          </div>

          {
    /* Sign-In Card */
  }
          <div className="lg:col-span-7 bg-white border border-neutral-200 rounded-xl p-8">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-[#0F766E]/10 flex items-center justify-center shrink-0">
                  <KeyRound className="w-5 h-5 text-[#0F766E]" />
                </div>
                <div>
                  <h2 className="font-display text-lg font-bold text-[#111315]">
                    {activeMeta.title}
                  </h2>
                  <p className="text-xs text-neutral-500">
                    {selectedPortal === "owner" ? "Verified Google Sign-In \xB7 Owner Oversight" : "Direct Sign-In \xB7 Owner-Issued Username & Password"}
                  </p>
                </div>
              </div>
            </div>

            <div className="border-t border-b border-neutral-100 py-5 my-5 space-y-2.5">
              {activeMeta.responsibilities.map((line, i) => <div key={i} className="flex items-start gap-2.5 text-sm text-neutral-700">
                  <Smartphone className="w-4 h-4 text-[#0F766E] mt-0.5 shrink-0" />
                  <span>{line}</span>
                </div>)}
            </div>

            {authError && <div className="mb-5 p-4 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 leading-relaxed">
                {authError}
              </div>}

            {accessDenied && signedInEmail && !profile && <div className="mb-5 p-5 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-950 space-y-2">
                <p className="font-semibold">Account inactive or awaiting authorization</p>
                <p className="text-xs text-amber-900 leading-relaxed">
                  Signed in as <span className="font-mono font-medium">{signedInEmail}</span>. This
                  account is either suspended or not yet registered in Mr. Ndei&apos;s Staff
                  Directory. Ask Mr. Ndei to activate or create your credentials under Owner
                  Dashboard → Staff &amp; Branches.
                </p>
                <button
    type="button"
    onClick={onSignOut}
    className="mt-2 inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-amber-950 bg-white border border-amber-300 rounded-md hover:bg-amber-100 transition-colors"
  >
                  <LogOut className="w-3.5 h-3.5" />
                  Switch Account
                </button>
              </div>}

            {!accessDenied && authMode === "credentials" && <form onSubmit={handleCredentialsSubmit} className="space-y-4">
                <div>
                  <label
    htmlFor="staff-login-username"
    className="block text-xs font-medium text-neutral-700 mb-1"
  >
                    Username or Email
                  </label>
                  <input
    id="staff-login-username"
    type="text"
    required
    autoComplete="username"
    value={loginIdentifier}
    onChange={(e) => setLoginIdentifier(e.target.value)}
    placeholder="e.g. grace.pos or david.tech"
    className="w-full px-3.5 py-2.5 text-sm font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
                </div>
                <div>
                  <label
    htmlFor="staff-login-password"
    className="block text-xs font-medium text-neutral-700 mb-1"
  >
                    Password
                  </label>
                  <div className="relative">
                    <input
    id="staff-login-password"
    type={showPassword ? "text" : "password"}
    required
    autoComplete="current-password"
    value={password}
    onChange={(e) => setPassword(e.target.value)}
    placeholder="Enter password provided by Mr. Ndei"
    className="w-full pl-3.5 pr-10 py-2.5 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
  />
                    <button
    type="button"
    onClick={() => setShowPassword((s) => !s)}
    className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700"
    aria-label={showPassword ? "Hide password" : "Show password"}
  >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <button
    type="submit"
    disabled={authLoading || signingIn}
    className="w-full py-3 px-5 rounded-lg bg-[#0F766E] text-white text-sm font-medium hover:bg-[#0D625B] disabled:opacity-60 transition-colors"
  >
                  {signingIn || authLoading ? "Signing in..." : `Sign in to ${portalLabel}`}
                </button>
              </form>}

            {!accessDenied && authMode === "google" && <button
    type="button"
    disabled={authLoading || signingIn}
    onClick={handleGoogleClick}
    className="w-full py-3 px-5 rounded-lg bg-[#111315] text-white text-sm font-medium hover:bg-neutral-800 disabled:opacity-60 transition-colors flex items-center justify-center gap-3"
  >
                <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                  <path
    fill="currentColor"
    d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81Z"
  />
                </svg>
                {signingIn || authLoading ? "Verifying Credentials..." : `Sign in with Google to ${portalLabel}`}
              </button>}

            <p className="mt-4 text-xs text-neutral-500 leading-relaxed">
              {selectedPortal === "owner" ? "Owner Oversight uses verified Google sign-in. Create shop attendant and technician usernames & passwords inside Owner Dashboard \u2192 Staff & Branches." : "Enter the username and password issued by Mr. Ndei to open your workspace directly without additional verification."}
            </p>
          </div>
        </div>
      </main>
    </div>;
};
export {
  AuthPortal
};
