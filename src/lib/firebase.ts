import { initializeApp, getApps } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
} from 'firebase/auth';
import type { User } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const FIREBASE_PROJECT_ID = String(firebaseConfig.projectId ?? '').trim();
export const FIREBASE_DATABASE_ID = String(firebaseConfig.firestoreDatabaseId ?? '').trim();
export const GOOGLE_CLOUD_PROJECT_NUMBER = String(firebaseConfig.messagingSenderId ?? '').trim();

export const SCOPES = [
  'openid',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive',
] as const;

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
export const auth = getAuth(app);
// Explicitly bind the provisioned Enterprise Firestore database ID (never default).
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

let connectionTested = false;
export async function testConnection(): Promise<void> {
  if (connectionTested) return;
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration: Firestore client is offline.');
    }
    // Permission denials or missing test doc are expected when rules deny /test/connection.
  }
}

void testConnection();

function createWorkspaceProvider(options: { forceConsent?: boolean; loginHint?: string | null } = {}): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of SCOPES) {
    provider.addScope(scope);
  }
  const params: Record<string, string> = {
    include_granted_scopes: 'true',
  };
  if (options.forceConsent) {
    params.prompt = 'consent';
  }
  if (options.loginHint) {
    params.login_hint = options.loginHint;
  }
  provider.setCustomParameters(params);
  return provider;
}

const workspaceProvider = createWorkspaceProvider();

// Basic Google Sign-In provider without Google Sheets/Drive scopes for Election-only users (e.g. Saksi TPS).
const electionOnlyProvider = new GoogleAuthProvider();

// Strictly in-memory token cache (never stored in localStorage or sessionStorage).
let isSigningIn = false;
let cachedAccessToken: string | null = null;

export function initAuth(
  onAuthSuccess: (user: User, workspaceToken: string | null) => void,
  onAuthFailure: () => void,
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (user) {
      onAuthSuccess(user, cachedAccessToken);
    } else if (!isSigningIn) {
      cachedAccessToken = null;
      onAuthFailure();
    }
  });
}

export async function googleSignIn(options: { forceConsent?: boolean } = {}): Promise<{ user: User; accessToken: string }> {
  isSigningIn = true;
  try {
    const loginHint = auth.currentUser?.email || null;
    const activeProvider =
      options.forceConsent || loginHint
        ? createWorkspaceProvider({ forceConsent: options.forceConsent, loginHint })
        : workspaceProvider;
    const result = await signInWithPopup(auth, activeProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Gagal mendapatkan izin akses Google Sheets dan Google Drive. Silakan coba lagi.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function googleSignInElectionOnly(): Promise<{ user: User }> {
  isSigningIn = true;
  try {
    const loginHint = auth.currentUser?.email || null;
    let activeProvider = electionOnlyProvider;
    if (loginHint) {
      activeProvider = new GoogleAuthProvider();
      activeProvider.setCustomParameters({ login_hint: loginHint });
    }
    const result = await signInWithPopup(auth, activeProvider);
    return { user: result.user };
  } finally {
    isSigningIn = false;
  }
}

export function formatFirebaseAuthError(err: unknown): string {
  const code =
    err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code
      : '';
  const msg = err instanceof Error ? err.message : 'Gagal masuk dengan Google.';

  switch (code) {
    case 'auth/popup-blocked':
      return 'Jendela pop-up login Google diblokir oleh browser Anda. Izinkan pop-up untuk situs ini lalu coba lagi.';
    case 'auth/popup-closed-by-user':
      return 'Jendela login Google ditutup sebelum selesai. Klik tombol login Google untuk mencoba lagi.';
    case 'auth/cancelled-popup-request':
      return 'Permintaan login sebelumnya dibatalkan. Tunggu sebentar lalu klik tombol login sekali saja.';
    case 'auth/unauthorized-domain':
      return `Domain ${window.location.hostname} belum didaftarkan untuk login Google. Tambahkan "${window.location.hostname}" pada Firebase Console (${FIREBASE_PROJECT_ID || 'proyek Anda'}) → Authentication → Settings → Authorized domains, lalu coba lagi.`;
    case 'auth/network-request-failed':
      return 'Koneksi internet terputus saat menghubungi Google. Periksa jaringan Anda lalu coba lagi.';
    case 'auth/web-storage-unsupported':
      return 'Browser memblokir cookie/penyimpanan untuk login Google (misalnya mode penyamaran ketat). Aktifkan cookie pihak ketiga atau buka di tab baru.';
    case 'auth/operation-not-allowed':
      return 'Metode login Google belum diaktifkan pada proyek autentikasi aplikasi ini.';
    case 'auth/internal-error':
      return 'Terjadi kendala sementara di jendela login Google. Pastikan cookie pihak ketiga diizinkan atau coba buka aplikasi di tab baru.';
    default:
      if (code === 'auth/access-denied' || msg.toLowerCase().includes('access_denied')) {
        return `Akses login Google diblokir (Testing mode). Admin proyek perlu membuka Google Cloud Console (${FIREBASE_PROJECT_ID || 'proyek Anda'}) → Auth Platform → Audience, lalu menambahkan email Anda ke Test users atau klik Publish app → Confirm.`;
      }
      if (msg.includes('popup')) {
        return 'Login Google dibatalkan atau jendela pop-up diblokir. Izinkan pop-up lalu coba lagi.';
      }
      return code ? `${msg} (${code})` : msg;
  }
}

export function getGoogleAccessToken(): string | null {
  return cachedAccessToken;
}

export async function googleLogout(): Promise<void> {
  cachedAccessToken = null;
  await auth.signOut();
}
