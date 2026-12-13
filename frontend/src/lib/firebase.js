import { getApps, initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, GoogleAuthProvider } from "firebase/auth";
import { doc, getDocFromServer, getFirestore } from "firebase/firestore";
import firebaseConfig from "../../../firebase-applet-config.json";
const app = initializeApp(firebaseConfig);
const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
const auth = getAuth(app);
const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: "select_account" });

const emulatorUrl = (import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_URL || "").trim();
const isLocalHost =
  typeof window !== "undefined" &&
  (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");
if (emulatorUrl && isLocalHost) {
  connectAuthEmulator(auth, emulatorUrl, { disableWarnings: true });
}

function getStaffCreatorAuth() {
  const existing = getApps().find((a) => a.name === "staff-creator");
  const secondaryApp = existing || initializeApp(firebaseConfig, "staff-creator");
  const secondaryAuth = getAuth(secondaryApp);
  if (emulatorUrl && isLocalHost && !secondaryAuth.emulatorConfig) {
    connectAuthEmulator(secondaryAuth, emulatorUrl, { disableWarnings: true });
  }
  return secondaryAuth;
}

function formatFirebaseAuthError(err, fallbackMessage) {
  const code = err?.code || "";
  const msg = err instanceof Error ? err.message : "";
  if (code === "auth/unauthorized-domain" || msg.includes("auth/unauthorized-domain")) {
    const host = typeof window !== "undefined" ? window.location.hostname : "localhost";
    return `Domain "${host}" is not authorized for Firebase Auth yet. Add "${host}" in Firebase Console → Project "${firebaseConfig.projectId}" → Authentication → Settings → Authorized domains.`;
  }
  return msg || fallbackMessage;
}
const OperationType = Object.freeze({
  CREATE: "create",
  UPDATE: "update",
  DELETE: "delete",
  LIST: "list",
  GET: "get",
  WRITE: "write"
});
function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map((provider) => ({
        providerId: provider.providerId,
        email: provider.email
      })) || []
    },
    operationType,
    path
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
async function testConnection() {
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      console.error("Please check your Firebase configuration.");
    }
  }
}
testConnection();
export {
  OperationType,
  auth,
  db,
  formatFirebaseAuthError,
  getStaffCreatorAuth,
  googleAuthProvider,
  handleFirestoreError
};
