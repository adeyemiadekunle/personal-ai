import { getApps, initializeApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User
} from "firebase/auth";
import firebaseConfig from "../../firebase-applet-config.json";

export const GOOGLE_WORKSPACE_SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/calendar.events"
] as const;

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of GOOGLE_WORKSPACE_SCOPES) {
  provider.addScope(scope);
}

let isSigningIn = false;
// Strictly in-memory OAuth access token cache (never stored in localStorage/sessionStorage)
let cachedGoogleAccessToken: string | null = null;

export interface WorkspaceUserSummary {
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

export function initGoogleWorkspaceAuth(
  onConnected: (user: WorkspaceUserSummary, token: string) => void,
  onDisconnected: () => void
): () => void {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user && cachedGoogleAccessToken) {
      onConnected(
        {
          email: user.email,
          displayName: user.displayName,
          photoURL: user.photoURL
        },
        cachedGoogleAccessToken
      );
    } else if (!isSigningIn) {
      cachedGoogleAccessToken = null;
      onDisconnected();
    }
  });
}

export async function signInGoogleWorkspace(): Promise<{
  user: WorkspaceUserSummary;
  accessToken: string;
}> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error("Could not obtain Google Workspace access token.");
    }
    cachedGoogleAccessToken = credential.accessToken;
    return {
      user: {
        email: result.user.email,
        displayName: result.user.displayName,
        photoURL: result.user.photoURL
      },
      accessToken: cachedGoogleAccessToken
    };
  } finally {
    isSigningIn = false;
  }
}

export function getGoogleWorkspaceAccessToken(): string | null {
  return cachedGoogleAccessToken;
}

export async function signOutGoogleWorkspace(): Promise<void> {
  cachedGoogleAccessToken = null;
  await auth.signOut();
}
