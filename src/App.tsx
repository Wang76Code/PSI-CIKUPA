import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import { Loader2, ShieldCheck, X } from 'lucide-react';
import type { SafeUser, UserPermissions } from './shared/schema';
import {
  APPS_SCRIPT_SPREADSHEET_ID,
  TARGET_SPREADSHEET_TITLE,
  formatTimestamp,
  isAppsScriptSpreadsheetId,
} from './shared/schema';
import type { ElectionInviteDoc, ElectionUserDoc } from './shared/electionSchema';
import { getElectionPermissions } from './shared/electionSchema';
import type { CoordInviteDoc, CoordUserDoc } from './shared/coordinationSchema';
import { getCoordPermissions } from './shared/coordinationSchema';
import {
  activateCoordSuperAdmin,
  claimCoordInvite,
  loadMyCoordAccess,
  recordCoordLogin,
} from './lib/coordinationClient';
import {
  GOOGLE_CLOUD_PROJECT_NUMBER,
  formatFirebaseAuthError,
  getGoogleAccessToken,
  googleLogout,
  googleSignIn,
  googleSignInElectionOnly,
  initAuth,
} from './lib/firebase';
import {
  bootstrapSuperAdminProfile,
  claimElectionInvite,
  formatUserFriendlyFirestoreError,
  loadMyElectionAccess,
} from './lib/firestoreClient';
import {
  ApiError,
  apiRequest,
  setActiveSpreadsheetId,
  setAuthErrorHandler,
  setSessionToken,
} from './lib/api';
import {
  AppLoginScreen,
  AutoConnectingScreen,
  ElectionAccessGateScreen,
  SignedOutLanding,
  SpreadsheetConnectScreen,
} from './components/AuthScreens';
import type { DriveScopeIssue, SpreadsheetDiscoveryResult } from './components/AuthScreens';
import { Layout, isCoordRoute, isElectionRoute } from './components/Layout';
import type { RouteKey } from './components/Layout';
import {
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  Modal,
  ToastContainer,
  btnPrimary,
  btnSecondary,
  inputClass,
  labelClass,
} from './components/UiPrimitives';
import type { ConfirmRequest, ToastItem } from './components/UiPrimitives';
import { PrintPreviewModal } from './components/PrintPreviewModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import type { PrintDocumentSpec } from './lib/exporters';
import { DashboardPage } from './pages/DashboardPage';
import { AnggotaPage } from './pages/AnggotaPage';
import { PengurusPage } from './pages/PengurusPage';
import { JabatanPage } from './pages/JabatanPage';
import { WilayahPage } from './pages/WilayahPage';
import { RapatPage } from './pages/RapatPage';
import { AbsensiPage } from './pages/AbsensiPage';
import { LaporanPage } from './pages/LaporanPage';
import { ImportPage } from './pages/ImportPage';
import { ExportPage } from './pages/ExportPage';
import { UsersPage } from './pages/UsersPage';
import { LogsPage } from './pages/LogsPage';
import { SettingsPage } from './pages/SettingsPage';
import type { SettingsTab } from './pages/SettingsPage';
import { MasterPemiluPage } from './pages/MasterPemiluPage';
import { AksesPemiluPage } from './pages/AksesPemiluPage';
import { AuditPemiluPage } from './pages/AuditPemiluPage';
import { KoordinasiDashboardPage } from './pages/KoordinasiDashboardPage';
import { StrukturOrganisasiPage } from './pages/StrukturOrganisasiPage';
import { ManajemenRapatPage } from './pages/ManajemenRapatPage';
import { TindakLanjutPage } from './pages/TindakLanjutPage';
import { LaporanKoordinasiPage } from './pages/LaporanKoordinasiPage';
import { AksesKoordinasiPage } from './pages/AksesKoordinasiPage';

interface SpreadsheetInfo {
  spreadsheetId: string;
  title: string;
  sheetCount: number;
  matchedVillageCount: number;
  anggotaCount: number;
  needsBootstrap: boolean;
  isAppsScript?: boolean;
}

const LS_SPREADSHEET_ID = 'simo_psi_spreadsheet_id';
const LS_SPREADSHEET_PINNED = 'simo_psi_spreadsheet_pinned';
const LS_THEME = 'simo_psi_theme';
const LS_CUSTOM_LOGO = 'simo_psi_custom_logo';
const SS_AUTH_MODE = 'simo_psi_auth_mode';

const READONLY_ORG_PERMISSIONS: UserPermissions = {
  canViewFullNik: false,
  canOverrideDuplicateNik: false,
  canManageUsers: false,
  canManageSettings: false,
  canBackupRestore: false,
  canAuditMigrate: false,
  canCreateAnggota: false,
  canEditAnggota: false,
  canDeleteAnggota: false,
  canPermanentDelete: false,
  canManageDpc: false,
  canManageDprt: false,
  canManageJabatan: false,
  canManageWilayah: false,
  canManageRapat: false,
  canDeleteRapat: false,
  canManageAbsensi: false,
  canImport: false,
  canExport: false,
  canViewLogs: false,
  isAllRegions: false,
  allowedVillage: null,
};

function readSavedSpreadsheetId(): string {
  try {
    return localStorage.getItem(LS_SPREADSHEET_ID) || '';
  } catch {
    return '';
  }
}

function readSpreadsheetPinned(): boolean {
  try {
    return localStorage.getItem(LS_SPREADSHEET_PINNED) === '1';
  } catch {
    return false;
  }
}

function readAuthMode(): 'sheets' | 'election' | null {
  try {
    const v = sessionStorage.getItem(SS_AUTH_MODE);
    return v === 'sheets' || v === 'election' ? v : null;
  } catch {
    return null;
  }
}

function writeAuthMode(mode: 'sheets' | 'election' | null): void {
  try {
    if (mode) sessionStorage.setItem(SS_AUTH_MODE, mode);
    else sessionStorage.removeItem(SS_AUTH_MODE);
  } catch {
    // ignore storage errors
  }
}

export default function App() {
  // Theme & custom logo (non-sensitive UI preferences)
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(LS_THEME) === 'dark';
    } catch {
      return false;
    }
  });
  const [customLogoUrl, setCustomLogoUrl] = useState<string | null>(() => {
    try {
      return localStorage.getItem(LS_CUSTOM_LOGO);
    } catch {
      return null;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem(LS_THEME, darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  const handleUpdateCustomLogo = (url: string | null) => {
    setCustomLogoUrl(url);
    try {
      if (url) localStorage.setItem(LS_CUSTOM_LOGO, url);
      else localStorage.removeItem(LS_CUSTOM_LOGO);
    } catch {
      // ignore quota errors
    }
  };

  // Auth & workspace connection state (gated behind auth by default)
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [googleUser, setGoogleUser] = useState<FirebaseUser | null>(null);
  const [isSigningInGoogle, setIsSigningInGoogle] = useState(false);
  const [isSigningInElection, setIsSigningInElection] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [appsScriptStatus, setAppsScriptStatus] = useState<'none' | 'needs_admin_secret' | 'ready'>('none');
  const appsScriptActiveRef = useRef(false);

  // Election (Firestore) access state
  const [electionOnlyMode, setElectionOnlyMode] = useState(false);
  const [electionLoading, setElectionLoading] = useState(false);
  const [electionBusy, setElectionBusy] = useState(false);
  const [electionError, setElectionError] = useState<string | null>(null);
  const [electionProfile, setElectionProfile] = useState<ElectionUserDoc | null>(null);
  const [pendingInvite, setPendingInvite] = useState<ElectionInviteDoc | null>(null);
  const [isBootstrapCandidate, setIsBootstrapCandidate] = useState(false);
  const [dismissInviteBanner, setDismissInviteBanner] = useState(false);
  const electionSeqRef = useRef(0);
  const activeElectionProfileRef = useRef<ElectionUserDoc | null>(null);

  // Coordination & Meeting Management (Firestore) access state
  const [coordProfile, setCoordProfile] = useState<CoordUserDoc | null>(null);
  const [coordPendingInvite, setCoordPendingInvite] = useState<CoordInviteDoc | null>(null);
  const [coordCanBootstrap, setCoordCanBootstrap] = useState(false);
  const [coordBusy, setCoordBusy] = useState(false);
  const [dismissCoordBanner, setDismissCoordBanner] = useState(false);
  const [autoOpenMeetingId, setAutoOpenMeetingId] = useState<string | undefined>(() => {
    try {
      const p = new URLSearchParams(window.location.search);
      return p.get('checkin') || undefined;
    } catch {
      return undefined;
    }
  });

  const [savedSpreadsheetId, setSavedSpreadsheetId] = useState<string>(readSavedSpreadsheetId);
  const [spreadsheetInfo, setSpreadsheetInfo] = useState<SpreadsheetInfo | null>(null);
  const [autoConnecting, setAutoConnecting] = useState(false);
  const [discovery, setDiscovery] = useState<SpreadsheetDiscoveryResult | null>(null);
  const [discoveryLoading, setDiscoveryLoading] = useState(false);
  const [scopeIssue, setScopeIssue] = useState<DriveScopeIssue>('none');
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [creatingSpreadsheet, setCreatingSpreadsheet] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const searchSeqRef = useRef(0);
  const autoConnectSeqRef = useRef(0);
  const lastAutoConnectTokenRef = useRef<string | null>(null);

  const [appUser, setAppUser] = useState<SafeUser | null>(null);
  const [permissions, setPermissions] = useState<UserPermissions | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Navigation & cross-page jump state
  const [activeRoute, setActiveRoute] = useState<RouteKey>('dashboard');
  const [refreshKey, setRefreshKey] = useState(0);
  const [syncedAt, setSyncedAt] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [jumpDesa, setJumpDesa] = useState<string | undefined>();
  const [jumpMemberId, setJumpMemberId] = useState<string | undefined>();
  const [jumpRapatId, setJumpRapatId] = useState<string | undefined>();
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('umum');
  const [printDoc, setPrintDoc] = useState<PrintDocumentSpec | null>(null);

  // Toasts & mandatory confirmation dialog
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmReq, setConfirmReq] = useState<ConfirmRequest | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Change password modal
  const [pwOpen, setPwOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwError, setPwError] = useState<string | null>(null);

  const activeElectionProfile =
    electionProfile && electionProfile.status === 'Aktif' ? electionProfile : null;
  const electionPermissions = useMemo(
    () => getElectionPermissions(activeElectionProfile),
    [activeElectionProfile],
  );

  const activeCoordProfile =
    coordProfile && coordProfile.status === 'Aktif' ? coordProfile : null;
  const coordPermissions = useMemo(
    () => getCoordPermissions(activeCoordProfile),
    [activeCoordProfile],
  );

  useEffect(() => {
    activeElectionProfileRef.current = activeElectionProfile;
  }, [activeElectionProfile]);

  const refreshCoordAccess = useCallback(async (user: FirebaseUser) => {
    try {
      const access = await loadMyCoordAccess(user);
      setCoordProfile(access.profile);
      setCoordPendingInvite(access.pendingInvite);
      setCoordCanBootstrap(access.isBootstrapCandidate || access.isElectionAdminCandidate);
      if (access.profile?.status === 'Aktif') {
        void recordCoordLogin(access.profile);
      }
      if (autoOpenMeetingId && access.profile?.status === 'Aktif') {
        setActiveRoute('koord-rapat');
      }
      return access;
    } catch {
      // Non-blocking: module stays hidden until activated
      return null;
    }
  }, [autoOpenMeetingId]);

  useEffect(() => {
    if (googleUser) {
      void refreshCoordAccess(googleUser);
    } else {
      setCoordProfile(null);
      setCoordPendingInvite(null);
      setCoordCanBootstrap(false);
    }
  }, [googleUser, refreshCoordAccess]);

  const handleActivateCoord = async () => {
    if (!googleUser) return;
    setCoordBusy(true);
    try {
      let profile: CoordUserDoc;
      if (coordPendingInvite) {
        profile = await claimCoordInvite(googleUser, coordPendingInvite);
      } else {
        profile = await activateCoordSuperAdmin(googleUser);
      }
      setCoordProfile(profile);
      setCoordPendingInvite(null);
      setCoordCanBootstrap(false);
      notify('success', `Modul Koordinasi & Rapat aktif sebagai ${profile.role}.`);
      setActiveRoute(autoOpenMeetingId ? 'koord-rapat' : 'koord-dashboard');
    } catch (err) {
      notify('error', formatUserFriendlyFirestoreError(err));
    } finally {
      setCoordBusy(false);
    }
  };

  const notify = useCallback((type: 'success' | 'error' | 'info', message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);

  const confirm = useCallback((req: ConfirmRequest) => {
    setConfirmReq(req);
  }, []);

  const runConfirm = async () => {
    if (!confirmReq) return;
    setConfirmBusy(true);
    try {
      await confirmReq.onConfirm();
      setConfirmReq(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  const refreshElectionAccess = useCallback(async (user: FirebaseUser) => {
    const seq = ++electionSeqRef.current;
    setElectionLoading(true);
    setElectionError(null);
    try {
      const access = await loadMyElectionAccess(user);
      if (seq !== electionSeqRef.current) return null;
      setElectionProfile(access.profile);
      setPendingInvite(access.pendingInvite);
      setIsBootstrapCandidate(access.isBootstrapCandidate);
      return access;
    } catch (err) {
      if (seq !== electionSeqRef.current) return null;
      setElectionError(formatUserFriendlyFirestoreError(err));
      return null;
    } finally {
      if (seq === electionSeqRef.current) {
        setElectionLoading(false);
      }
    }
  }, []);

  const persistSpreadsheetInfo = useCallback((info: SpreadsheetInfo, options?: { manualPin?: boolean }) => {
    setSpreadsheetInfo(info);
    setActiveSpreadsheetId(info.spreadsheetId);
    setSavedSpreadsheetId(info.spreadsheetId);
    setScopeIssue('none');
    setConnectError(null);
    setLoginError(null);
    try {
      if (!isAppsScriptSpreadsheetId(info.spreadsheetId)) {
        localStorage.setItem(LS_SPREADSHEET_ID, info.spreadsheetId);
        if (options?.manualPin === true) {
          localStorage.setItem(LS_SPREADSHEET_PINNED, '1');
        } else if (options?.manualPin === false) {
          localStorage.removeItem(LS_SPREADSHEET_PINNED);
        }
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const applyGoogleConnectError = useCallback((err: unknown, fallbackMessage: string) => {
    if (err instanceof ApiError && err.code === 'GOOGLE_UNAUTHORIZED') {
      lastAutoConnectTokenRef.current = null;
      setSessionToken(null);
      setActiveSpreadsheetId(null);
      setSpreadsheetInfo(null);
      setAppUser(null);
      setPermissions(null);
      if (activeElectionProfileRef.current) {
        setElectionOnlyMode(true);
        setActiveRoute((r) => (isElectionRoute(r) ? r : 'master-pemilu'));
        notify('info', 'Sesi Google Sheets berakhir. Anda dialihkan ke mode Modul Pemilu.');
      } else {
        setNeedsAuth(true);
        setAuthNotice(err.message);
      }
      return;
    }
    if (err instanceof ApiError && err.code === 'DRIVE_SCOPE_MISSING') {
      setScopeIssue('drive_scope');
      setConnectError(err.message);
      return;
    }
    if (err instanceof ApiError && err.code === 'SHEETS_SCOPE_MISSING') {
      setScopeIssue('sheets_scope');
      setConnectError(err.message);
      return;
    }
    if (err instanceof ApiError && err.code === 'DRIVE_API_DISABLED') {
      setScopeIssue('drive_disabled');
      setConnectError(err.message);
      return;
    }
    setConnectError(err instanceof Error ? err.message : fallbackMessage);
  }, [notify]);

  const runAutoConnect = useCallback(
    async (overrideToken?: string) => {
      if (overrideToken && lastAutoConnectTokenRef.current === overrideToken) {
        return;
      }
      if (overrideToken) {
        lastAutoConnectTokenRef.current = overrideToken;
      }
      const seq = ++autoConnectSeqRef.current;
      setAutoConnecting(true);
      setConnectError(null);
      setScopeIssue('none');
      try {
        const res = await apiRequest<
          | { connected: true; source: 'default' | 'saved' | 'discovered'; spreadsheet: SpreadsheetInfo }
          | { connected: false; discovery: SpreadsheetDiscoveryResult }
        >('/spreadsheets/auto-connect', {
          method: 'POST',
          body: {
            preferredSpreadsheetId: readSavedSpreadsheetId(),
            manualPin: readSpreadsheetPinned(),
          },
          overrideGoogleToken: overrideToken,
          skipAuthRedirect: true,
        });
        if (seq !== autoConnectSeqRef.current) return;
        if (res.connected) {
          persistSpreadsheetInfo(
            res.spreadsheet,
            res.source === 'saved' ? undefined : { manualPin: false },
          );
          if (res.source === 'discovered') {
            notify('success', `Terhubung otomatis ke "${res.spreadsheet.title}".`);
          }
        } else {
          setDiscovery(res.discovery);
        }
      } catch (err) {
        if (seq !== autoConnectSeqRef.current) return;
        applyGoogleConnectError(err, 'Gagal menghubungkan spreadsheet secara otomatis.');
      } finally {
        if (seq === autoConnectSeqRef.current) {
          setAutoConnecting(false);
        }
      }
    },
    [applyGoogleConnectError, notify, persistSpreadsheetInfo],
  );

  const loadDriveFiles = useCallback(
    async (search = '') => {
      const seq = ++searchSeqRef.current;
      setDiscoveryLoading(true);
      setConnectError(null);
      setScopeIssue('none');
      try {
        const res = await apiRequest<SpreadsheetDiscoveryResult>('/spreadsheets/discover', {
          query: search ? { q: search } : undefined,
          skipAuthRedirect: true,
        });
        if (seq !== searchSeqRef.current) return;
        setDiscovery(res);
      } catch (err) {
        if (seq !== searchSeqRef.current) return;
        applyGoogleConnectError(err, 'Gagal memuat daftar Google Drive.');
      } finally {
        if (seq === searchSeqRef.current) {
          setDiscoveryLoading(false);
        }
      }
    },
    [applyGoogleConnectError],
  );

  useEffect(() => {
    setAuthErrorHandler((code, message) => {
      if (code === 'GOOGLE_UNAUTHORIZED') {
        lastAutoConnectTokenRef.current = null;
        setSessionToken(null);
        setActiveSpreadsheetId(null);
        setSpreadsheetInfo(null);
        setAppUser(null);
        setPermissions(null);
        setAutoConnecting(false);
        if (activeElectionProfileRef.current) {
          setElectionOnlyMode(true);
          setActiveRoute((r) => (isElectionRoute(r) ? r : 'master-pemilu'));
          notify('info', 'Sesi Google Sheets berakhir. Anda tetap masuk pada Modul Pemilu.');
        } else {
          setNeedsAuth(true);
          setAuthNotice(message);
        }
      } else if (code === 'SESSION_UNAUTHORIZED') {
        setSessionToken(null);
        setAppUser(null);
        setPermissions(null);
        setLoginError(message);
      }
    });
    return () => setAuthErrorHandler(null);
  }, [notify]);

  useEffect(() => {
    let active = true;
    apiRequest<{ hasAppsScriptUrl?: boolean; appsScriptReady?: boolean }>('/config/public', {
      skipAuthRedirect: true,
    })
      .then((cfg) => {
        if (!active) return;
        if (cfg.appsScriptReady) setAppsScriptStatus('ready');
        else if (cfg.hasAppsScriptUrl) setAppsScriptStatus('needs_admin_secret');
        else setAppsScriptStatus('none');
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const unsub = initAuth(
      (user, workspaceToken) => {
        setGoogleUser(user);
        if (workspaceToken) {
          writeAuthMode('sheets');
          setElectionOnlyMode(false);
          setNeedsAuth(false);
          setIsCheckingAuth(false);
          void refreshElectionAccess(user);
          if (lastAutoConnectTokenRef.current !== workspaceToken) {
            setAutoConnecting(true);
            void runAutoConnect(workspaceToken);
          }
          return;
        }

        // No in-memory Workspace OAuth token (page reload or Election/Coordination-only login).
        const preferredMode = readAuthMode();
        void Promise.all([refreshElectionAccess(user), refreshCoordAccess(user)]).then(
          ([access, coordAccess]) => {
            const hasElectionPath = Boolean(
              access &&
                ((access.profile && access.profile.status === 'Aktif') ||
                  access.pendingInvite ||
                  access.isBootstrapCandidate),
            );
            const hasCoordPath = Boolean(
              coordAccess &&
                ((coordAccess.profile && coordAccess.profile.status === 'Aktif') ||
                  coordAccess.pendingInvite ||
                  coordAccess.isBootstrapCandidate ||
                  coordAccess.isElectionAdminCandidate),
            );
            if (preferredMode === 'election' || hasElectionPath || hasCoordPath) {
              setElectionOnlyMode(true);
              setNeedsAuth(false);
              if (access?.profile?.status === 'Aktif') {
                setActiveRoute((r) => (isElectionRoute(r) || isCoordRoute(r) ? r : 'master-pemilu'));
              } else if (coordAccess?.profile?.status === 'Aktif') {
                setActiveRoute((r) => (isCoordRoute(r) ? r : 'koord-dashboard'));
              }
            } else {
              // Pure-Sheets user reloaded without an OAuth token -> show normal sign-in landing.
              setNeedsAuth(true);
            }
            setIsCheckingAuth(false);
          },
        );
      },
      () => {
        lastAutoConnectTokenRef.current = null;
        electionSeqRef.current++;
        setGoogleUser(null);
        setElectionProfile(null);
        setPendingInvite(null);
        setIsBootstrapCandidate(false);
        setElectionOnlyMode(false);
        if (!appsScriptActiveRef.current) {
          setNeedsAuth(true);
        }
        setIsCheckingAuth(false);
      },
    );
    return unsub;
  }, [runAutoConnect, refreshElectionAccess, refreshCoordAccess]);

  const handleGoogleSignIn = async (forceConsent = false) => {
    appsScriptActiveRef.current = false;
    setIsSigningInGoogle(true);
    setAuthNotice(null);
    setConnectError(null);
    try {
      const res = await googleSignIn({ forceConsent });
      writeAuthMode('sheets');
      setElectionOnlyMode(false);
      setGoogleUser(res.user);
      setScopeIssue('none');
      void refreshElectionAccess(res.user);
      const shouldRun = forceConsent || lastAutoConnectTokenRef.current !== res.accessToken;
      if (forceConsent) {
        lastAutoConnectTokenRef.current = null;
      }
      if (shouldRun) {
        setAutoConnecting(true);
      }
      setNeedsAuth(false);
      if (shouldRun) {
        await runAutoConnect(res.accessToken);
      }
    } catch (err) {
      setAutoConnecting(false);
      const friendly = formatFirebaseAuthError(err);
      if (forceConsent && !needsAuth) setConnectError(friendly);
      else setAuthNotice(friendly);
    } finally {
      setIsSigningInGoogle(false);
    }
  };

  const handleReauthDriveInPlace = useCallback(async (): Promise<boolean> => {
    try {
      const res = await googleSignIn({ forceConsent: true });
      setGoogleUser(res.user);
      setScopeIssue('none');
      return true;
    } catch (err) {
      notify('error', formatFirebaseAuthError(err));
      return false;
    }
  }, [notify]);

  const handleOpenAppsScriptLogin = () => {
    autoConnectSeqRef.current++;
    appsScriptActiveRef.current = true;
    writeAuthMode(null);
    setElectionOnlyMode(false);
    setAutoConnecting(false);
    setAuthNotice(null);
    setConnectError(null);
    setLoginError(null);
    setActiveSpreadsheetId(APPS_SCRIPT_SPREADSHEET_ID);
    setSpreadsheetInfo({
      spreadsheetId: APPS_SCRIPT_SPREADSHEET_ID,
      title: TARGET_SPREADSHEET_TITLE,
      sheetCount: 0,
      matchedVillageCount: 0,
      anggotaCount: 0,
      needsBootstrap: false,
      isAppsScript: true,
    });
    setNeedsAuth(false);
  };

  const handleDirectAppsScriptLogin = async (username: string, password: string) => {
    setLoginBusy(true);
    setLoginError(null);
    setAuthNotice(null);
    try {
      const res = await apiRequest<{
        sessionToken: string;
        user: SafeUser;
        permissions: UserPermissions;
        spreadsheet: SpreadsheetInfo;
      }>('/auth/login', {
        method: 'POST',
        body: { spreadsheetId: APPS_SCRIPT_SPREADSHEET_ID, username, password },
        skipAuthRedirect: true,
      });
      autoConnectSeqRef.current++;
      appsScriptActiveRef.current = true;
      writeAuthMode(null);
      setElectionOnlyMode(false);
      setAutoConnecting(false);
      setConnectError(null);
      setActiveSpreadsheetId(res.spreadsheet.spreadsheetId);
      setSpreadsheetInfo(res.spreadsheet);
      setSessionToken(res.sessionToken);
      setAppUser(res.user);
      setPermissions(res.permissions);
      setSyncedAt(formatTimestamp());
      setActiveRoute('dashboard');
      setNeedsAuth(false);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Login gagal.');
    } finally {
      setLoginBusy(false);
    }
  };

  const handleSignInElectionOnly = async () => {
    setIsSigningInElection(true);
    setAuthNotice(null);
    setElectionError(null);
    try {
      const res = await googleSignInElectionOnly();
      writeAuthMode('election');
      setGoogleUser(res.user);
      setElectionOnlyMode(true);
      setNeedsAuth(false);
      const [access, coordAccess] = await Promise.all([
        refreshElectionAccess(res.user),
        refreshCoordAccess(res.user),
      ]);
      if (access?.profile?.status === 'Aktif') {
        setActiveRoute('master-pemilu');
        notify('success', `Selamat datang, ${access.profile.namaLengkap}!`);
      } else if (coordAccess?.profile?.status === 'Aktif') {
        setActiveRoute(autoOpenMeetingId ? 'koord-rapat' : 'koord-dashboard');
        notify('success', `Selamat datang, ${coordAccess.profile.namaLengkap}!`);
      }
    } catch (err) {
      setAuthNotice(formatFirebaseAuthError(err));
    } finally {
      setIsSigningInElection(false);
    }
  };

  const handleEnterElectionOnly = useCallback(() => {
    autoConnectSeqRef.current++;
    setAutoConnecting(false);
    writeAuthMode('election');
    setElectionOnlyMode(true);
    if (activeElectionProfile) {
      setActiveRoute((r) => (isElectionRoute(r) || isCoordRoute(r) ? r : 'master-pemilu'));
    } else if (activeCoordProfile) {
      setActiveRoute((r) => (isCoordRoute(r) ? r : 'koord-dashboard'));
    }
  }, [activeElectionProfile, activeCoordProfile]);

  const handleConnectSheetsFromElection = useCallback(() => {
    const token = getGoogleAccessToken();
    if (token) {
      writeAuthMode('sheets');
      setElectionOnlyMode(false);
      if (!spreadsheetInfo) {
        void runAutoConnect(token);
      }
      return;
    }
    void handleGoogleSignIn(false);
  }, [spreadsheetInfo, runAutoConnect]);

  const handleBootstrapElectionAdmin = async (namaLengkap: string) => {
    if (!googleUser) return;
    setElectionBusy(true);
    setElectionError(null);
    try {
      const created = await bootstrapSuperAdminProfile(googleUser, namaLengkap);
      setElectionProfile(created);
      setIsBootstrapCandidate(false);
      setDismissInviteBanner(true);
      if (!appUser) {
        setActiveRoute('master-pemilu');
      }
      notify('success', 'Akses Super Administrator Modul Pemilu berhasil diaktifkan.');
    } catch (err) {
      setElectionError(formatUserFriendlyFirestoreError(err));
    } finally {
      setElectionBusy(false);
    }
  };

  const handleClaimElectionInvite = async (namaLengkap: string) => {
    if (!googleUser || !pendingInvite) return;
    setElectionBusy(true);
    setElectionError(null);
    try {
      const created = await claimElectionInvite(googleUser, pendingInvite, namaLengkap);
      setElectionProfile(created);
      setPendingInvite(null);
      setDismissInviteBanner(true);
      if (!appUser) {
        setActiveRoute('master-pemilu');
      }
      notify('success', `Akses Modul Pemilu aktif sebagai ${created.role}.`);
    } catch (err) {
      setElectionError(formatUserFriendlyFirestoreError(err));
    } finally {
      setElectionBusy(false);
    }
  };

  const handleSignOutGoogle = async () => {
    appsScriptActiveRef.current = false;
    autoConnectSeqRef.current++;
    searchSeqRef.current++;
    electionSeqRef.current++;
    lastAutoConnectTokenRef.current = null;
    writeAuthMode(null);
    if (appUser) {
      await apiRequest('/auth/logout', { method: 'POST', skipAuthRedirect: true }).catch(() => {});
    }
    setSessionToken(null);
    setActiveSpreadsheetId(null);
    setAppUser(null);
    setPermissions(null);
    setSpreadsheetInfo(null);
    setAutoConnecting(false);
    setDiscovery(null);
    setScopeIssue('none');
    setConnectingId(null);
    setCreatingSpreadsheet(false);
    setConnectError(null);
    setElectionProfile(null);
    setPendingInvite(null);
    setIsBootstrapCandidate(false);
    setElectionOnlyMode(false);
    setElectionError(null);
    setDismissInviteBanner(false);
    setCoordProfile(null);
    setCoordPendingInvite(null);
    setCoordCanBootstrap(false);
    setDismissCoordBanner(false);
    await googleLogout().catch(() => {});
    setNeedsAuth(true);
  };

  const handleOpenSpreadsheetPicker = useCallback(() => {
    const wasAppsScript = appsScriptActiveRef.current;
    appsScriptActiveRef.current = false;
    autoConnectSeqRef.current++;
    setAutoConnecting(false);
    setSessionToken(null);
    setAppUser(null);
    setPermissions(null);
    setSpreadsheetInfo(null);
    setActiveSpreadsheetId(null);
    setConnectError(null);
    setScopeIssue('none');
    if (wasAppsScript && !getGoogleAccessToken()) {
      setNeedsAuth(true);
      return;
    }
    void loadDriveFiles('');
  }, [loadDriveFiles]);

  const handleCancelAutoConnect = useCallback(() => {
    autoConnectSeqRef.current++;
    setAutoConnecting(false);
    void loadDriveFiles('');
  }, [loadDriveFiles]);

  const handleSelectSpreadsheet = async (spreadsheetId: string) => {
    autoConnectSeqRef.current++;
    setAutoConnecting(false);
    setConnectingId(spreadsheetId);
    setConnectError(null);
    try {
      const info = await apiRequest<SpreadsheetInfo>('/spreadsheets/inspect', {
        method: 'POST',
        body: { spreadsheetId },
        skipAuthRedirect: true,
      });
      persistSpreadsheetInfo(info, { manualPin: true });
    } catch (err) {
      applyGoogleConnectError(err, 'Gagal menghubungkan spreadsheet.');
    } finally {
      setConnectingId(null);
    }
  };

  const handleCreateSpreadsheet = (title: string) => {
    confirm({
      title: 'Buat Google Spreadsheet Database Baru?',
      description: `Akan membuat spreadsheet privat baru di Google Drive Anda dengan nama:\n"${title}"\n\nBerisi seluruh sheet inti, 14 sheet wilayah Cikupa, rumus DASHBOARD, dan 3 sheet pendukung audit.`,
      confirmLabel: 'Buat Spreadsheet',
      onConfirm: async () => {
        setCreatingSpreadsheet(true);
        setConnectError(null);
        try {
          const created = await apiRequest<{ spreadsheetId: string; title: string; sheetCount: number }>('/spreadsheets/create', {
            method: 'POST',
            body: { title },
            skipAuthRedirect: true,
          });
          persistSpreadsheetInfo(
            {
              ...created,
              matchedVillageCount: 14,
              anggotaCount: 0,
              needsBootstrap: true,
            },
            { manualPin: true },
          );
          notify('success', 'Spreadsheet database baru berhasil dibuat.');
        } catch (err) {
          applyGoogleConnectError(err, 'Gagal membuat spreadsheet.');
        } finally {
          setCreatingSpreadsheet(false);
        }
      },
    });
  };

  const handleBootstrap = (namaLengkap: string, username: string, password: string) => {
    if (!spreadsheetInfo) return;
    confirm({
      title: 'Simpan Akun Super Admin Pertama?',
      description: `Membuat akun Super Admin @${username} (${namaLengkap}) pada sheet USERS. Kata sandi disimpan dalam bentuk hash aman (scrypt).`,
      confirmLabel: 'Simpan & Masuk',
      onConfirm: async () => {
        setLoginBusy(true);
        setLoginError(null);
        try {
          const res = await apiRequest<{ sessionToken: string; user: SafeUser; permissions: UserPermissions }>('/auth/bootstrap', {
            method: 'POST',
            body: { spreadsheetId: spreadsheetInfo.spreadsheetId, namaLengkap, username, password },
            skipAuthRedirect: true,
          });
          setSessionToken(res.sessionToken);
          setAppUser(res.user);
          setPermissions(res.permissions);
          setElectionOnlyMode(false);
          setSyncedAt(formatTimestamp());
          setActiveRoute('dashboard');
          notify('success', `Selamat datang, ${res.user.namaLengkap}!`);
        } catch (err) {
          if (err instanceof ApiError && (err.code === 'GOOGLE_UNAUTHORIZED' || err.code === 'SHEETS_SCOPE_MISSING')) {
            if (err.code === 'SHEETS_SCOPE_MISSING') setSpreadsheetInfo(null);
            applyGoogleConnectError(err, 'Gagal membuat akun Super Admin.');
          } else {
            setLoginError(err instanceof Error ? err.message : 'Gagal membuat akun Super Admin.');
          }
        } finally {
          setLoginBusy(false);
        }
      },
    });
  };

  const handleAppLogin = async (username: string, password: string) => {
    if (!spreadsheetInfo) return;
    setLoginBusy(true);
    setLoginError(null);
    try {
      const res = await apiRequest<{
        sessionToken: string;
        user: SafeUser;
        permissions: UserPermissions;
        spreadsheet?: SpreadsheetInfo;
      }>('/auth/login', {
        method: 'POST',
        body: { spreadsheetId: spreadsheetInfo.spreadsheetId, username, password },
        skipAuthRedirect: true,
      });
      if (res.spreadsheet) {
        setSpreadsheetInfo(res.spreadsheet);
        setActiveSpreadsheetId(res.spreadsheet.spreadsheetId);
      }
      setSessionToken(res.sessionToken);
      setAppUser(res.user);
      setPermissions(res.permissions);
      setElectionOnlyMode(false);
      setSyncedAt(formatTimestamp());
      setActiveRoute('dashboard');
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'GOOGLE_UNAUTHORIZED' || err.code === 'SHEETS_SCOPE_MISSING')) {
        if (err.code === 'SHEETS_SCOPE_MISSING') setSpreadsheetInfo(null);
        applyGoogleConnectError(err, 'Login gagal.');
      } else if (err instanceof ApiError && err.code === 'USERS_EMPTY') {
        setSpreadsheetInfo((prev) => (prev ? { ...prev, needsBootstrap: true } : prev));
        setLoginError(null);
      } else {
        setLoginError(err instanceof Error ? err.message : 'Login gagal.');
      }
    } finally {
      setLoginBusy(false);
    }
  };

  const handleRegister = async (namaLengkap: string, username: string, password: string) => {
    if (!spreadsheetInfo) return;
    setLoginBusy(true);
    setLoginError(null);
    try {
      const res = await apiRequest<{
        sessionToken: string;
        user: SafeUser;
        permissions: UserPermissions;
      }>('/auth/register', {
        method: 'POST',
        body: { spreadsheetId: spreadsheetInfo.spreadsheetId, namaLengkap, username, password },
        skipAuthRedirect: true,
      });
      setSessionToken(res.sessionToken);
      setAppUser(res.user);
      setPermissions(res.permissions);
      setElectionOnlyMode(false);
      setSyncedAt(formatTimestamp());
      setActiveRoute('dashboard');
      notify('success', `Pendaftaran berhasil! Selamat datang, ${res.user.namaLengkap} (Viewer).`);
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'GOOGLE_UNAUTHORIZED' || err.code === 'SHEETS_SCOPE_MISSING')) {
        if (err.code === 'SHEETS_SCOPE_MISSING') setSpreadsheetInfo(null);
        applyGoogleConnectError(err, 'Pendaftaran gagal.');
      } else if (err instanceof ApiError && err.code === 'USERS_EMPTY') {
        setSpreadsheetInfo((prev) => (prev ? { ...prev, needsBootstrap: true } : prev));
        setLoginError(null);
      } else {
        setLoginError(err instanceof Error ? err.message : 'Pendaftaran gagal.');
      }
    } finally {
      setLoginBusy(false);
    }
  };

  const handleAppLogout = async () => {
    const wasAppsScript = Boolean(spreadsheetInfo && isAppsScriptSpreadsheetId(spreadsheetInfo.spreadsheetId));
    await apiRequest('/auth/logout', { method: 'POST', skipAuthRedirect: true }).catch(() => {});
    setSessionToken(null);
    setAppUser(null);
    setPermissions(null);
    setElectionOnlyMode(false);
    if (wasAppsScript && !getGoogleAccessToken()) {
      appsScriptActiveRef.current = false;
      setSpreadsheetInfo(null);
      setActiveSpreadsheetId(null);
      setNeedsAuth(true);
    }
    notify('info', 'Anda telah keluar dari sesi SIMO.');
  };

  const isSheetsConnected = Boolean(appUser && permissions && spreadsheetInfo && !electionOnlyMode);
  const isAppsScriptMode = Boolean(
    isSheetsConnected && spreadsheetInfo && isAppsScriptSpreadsheetId(spreadsheetInfo.spreadsheetId),
  );

  const handleManualSync = async () => {
    setSyncing(true);
    try {
      if (isSheetsConnected) {
        const res = await apiRequest<{ syncedAt: string }>('/sync', { method: 'POST' });
        setSyncedAt(res.syncedAt);
        setRefreshKey((k) => k + 1);
        notify('success', 'Data berhasil disinkronkan dari Google Sheets.');
      } else {
        setRefreshKey((k) => k + 1);
        setSyncedAt(formatTimestamp());
        notify('info', 'Data Pemilu dimuat ulang.');
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal menyinkronkan.');
    } finally {
      setSyncing(false);
    }
  };

  const handleDataChanged = useCallback((stamp?: string) => {
    setSyncedAt(stamp || formatTimestamp());
  }, []);

  const handleChangePasswordSubmit = (e: FormEvent) => {
    e.preventDefault();
    setPwError(null);
    if (newPassword.length < 8) {
      setPwError('Kata sandi baru minimal 8 karakter.');
      return;
    }
    confirm({
      title: 'Ubah Kata Sandi?',
      description: 'Perbarui kata sandi akun Anda pada sheet USERS. Sesi di perangkat lain akan otomatis dikeluarkan.',
      confirmLabel: 'Ubah Kata Sandi',
      onConfirm: async () => {
        try {
          await apiRequest('/auth/change-password', {
            method: 'POST',
            body: { currentPassword, newPassword },
          });
          setPwOpen(false);
          setCurrentPassword('');
          setNewPassword('');
          notify('success', 'Kata sandi berhasil diubah.');
        } catch (err) {
          setPwError(err instanceof Error ? err.message : 'Gagal mengubah kata sandi.');
        }
      },
    });
  };

  const canShortcutToElection = Boolean(
    activeElectionProfile ||
      pendingInvite ||
      isBootstrapCandidate ||
      activeCoordProfile ||
      coordPendingInvite ||
      coordCanBootstrap,
  );
  const electionShortcutLabel = activeElectionProfile
    ? `Masuk langsung ke Modul Pemilu sebagai ${activeElectionProfile.role}.`
    : activeCoordProfile
      ? `Masuk langsung ke Modul Koordinasi & Rapat sebagai ${activeCoordProfile.role}.`
      : coordPendingInvite
        ? `Undangan Modul Koordinasi & Rapat ditemukan (${coordPendingInvite.role}).`
        : pendingInvite
          ? `Undangan Modul Pemilu ditemukan (${pendingInvite.role}).`
          : 'Email Anda dapat langsung mengaktifkan Super Administrator.';

  const overlays = (
    <>
      <ConfirmDialog
        request={confirmReq}
        busy={confirmBusy}
        onCancel={() => !confirmBusy && setConfirmReq(null)}
        onConfirm={runConfirm}
      />
      <ToastContainer toasts={toasts} onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))} />
      <OfflineIndicator />
    </>
  );

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8F9FA] dark:bg-[#0D0F12]">
        <Loader2 className="h-7 w-7 animate-spin text-[#C81E2B]" />
      </div>
    );
  }

  if (needsAuth) {
    return (
      <>
        <SignedOutLanding
          onSignIn={() => void handleGoogleSignIn(false)}
          isSigningIn={isSigningInGoogle}
          onSignInElectionOnly={() => void handleSignInElectionOnly()}
          isSigningInElection={isSigningInElection}
          appsScriptStatus={appsScriptStatus}
          onDirectLogin={(u, p) => void handleDirectAppsScriptLogin(u, p)}
          directLoginBusy={loginBusy}
          directLoginError={loginError}
          onOpenAppsScriptLogin={handleOpenAppsScriptLogin}
          notice={authNotice}
          customLogoUrl={customLogoUrl}
        />
        {overlays}
      </>
    );
  }

  // Standalone gate (when user chose Election/Coordination mode and has neither active profile yet)
  if (electionOnlyMode && !activeElectionProfile && !activeCoordProfile) {
    return (
      <>
        <ElectionAccessGateScreen
          googleEmail={googleUser?.email || 'Akun Google'}
          displayName={googleUser?.displayName || ''}
          isBootstrapCandidate={isBootstrapCandidate}
          pendingInvite={pendingInvite}
          coordPendingInvite={coordPendingInvite}
          coordCanBootstrap={coordCanBootstrap}
          isDeactivated={Boolean(electionProfile && electionProfile.status === 'Nonaktif')}
          isCoordDeactivated={Boolean(coordProfile && coordProfile.status === 'Nonaktif')}
          loading={electionLoading}
          busy={electionBusy || coordBusy}
          error={electionError}
          onBootstrapAdmin={(nama) => void handleBootstrapElectionAdmin(nama)}
          onClaimInvite={(nama) => void handleClaimElectionInvite(nama)}
          onActivateCoord={() => void handleActivateCoord()}
          onRetry={() => {
            if (googleUser) {
              void refreshElectionAccess(googleUser);
              void refreshCoordAccess(googleUser);
            }
          }}
          onConnectSheets={handleConnectSheetsFromElection}
          onSignOutGoogle={() => void handleSignOutGoogle()}
          customLogoUrl={customLogoUrl}
        />
        {overlays}
      </>
    );
  }

  if (!electionOnlyMode) {
    if (!spreadsheetInfo) {
      if (autoConnecting) {
        return (
          <>
            <AutoConnectingScreen
              googleEmail={googleUser?.email || 'Akun Google'}
              onCancelAutoConnect={handleCancelAutoConnect}
              onSignOutGoogle={() => void handleSignOutGoogle()}
              customLogoUrl={customLogoUrl}
            />
            {overlays}
          </>
        );
      }
      return (
        <>
          <SpreadsheetConnectScreen
            googleEmail={googleUser?.email || 'Akun Google'}
            savedSpreadsheetId={savedSpreadsheetId}
            discovery={discovery}
            discoveryLoading={discoveryLoading}
            scopeIssue={scopeIssue}
            isReauthing={isSigningInGoogle}
            connectingId={connectingId}
            creating={creatingSpreadsheet}
            error={connectError}
            onSelectSpreadsheet={handleSelectSpreadsheet}
            onRefreshDrive={() => void loadDriveFiles('')}
            onSearchDrive={loadDriveFiles}
            onReauthDrive={() => void handleGoogleSignIn(true)}
            onCreateNew={handleCreateSpreadsheet}
            onSignOutGoogle={() => void handleSignOutGoogle()}
            onEnterElectionOnly={canShortcutToElection ? handleEnterElectionOnly : undefined}
            electionReadyLabel={electionShortcutLabel}
            customLogoUrl={customLogoUrl}
            projectNumber={GOOGLE_CLOUD_PROJECT_NUMBER}
          />
          {overlays}
        </>
      );
    }

    if (!appUser || !permissions) {
      return (
        <>
          <AppLoginScreen
            spreadsheetInfo={spreadsheetInfo}
            busy={loginBusy}
            error={loginError}
            onLogin={handleAppLogin}
            onBootstrap={handleBootstrap}
            onRegister={handleRegister}
            onBackToSpreadsheet={handleOpenSpreadsheetPicker}
            onSignOutGoogle={() => void handleSignOutGoogle()}
            onEnterElectionOnly={canShortcutToElection ? handleEnterElectionOnly : undefined}
            hasGoogleSession={Boolean(googleUser && getGoogleAccessToken())}
            googleEmail={googleUser?.email || ''}
            customLogoUrl={customLogoUrl}
            onClearError={() => setLoginError(null)}
          />
          {overlays}
        </>
      );
    }
  }

  const effectiveUser: SafeUser = appUser ?? {
    idUser: activeElectionProfile?.uid || activeCoordProfile?.uid || 'USER',
    namaLengkap:
      activeElectionProfile?.namaLengkap ||
      activeCoordProfile?.namaLengkap ||
      googleUser?.displayName ||
      'Pengguna',
    username:
      activeElectionProfile?.email ||
      activeCoordProfile?.email ||
      googleUser?.email ||
      'pengguna',
    role: 'VIEWER',
    tingkatAkses: activeElectionProfile ? 'PEMILU' : 'KOORDINASI',
    wilayahAkses: activeElectionProfile?.scopeName || activeCoordProfile?.villageName || '—',
    statusAkun: 'Aktif',
    terakhirLogin: '',
    dibuatPada: '',
  };
  const effectivePermissions: UserPermissions = permissions ?? READONLY_ORG_PERMISSIONS;
  const resolvedRoute: RouteKey =
    !isSheetsConnected && !isElectionRoute(activeRoute) && !isCoordRoute(activeRoute)
      ? activeElectionProfile
        ? 'master-pemilu'
        : 'koord-dashboard'
      : !isSheetsConnected && isElectionRoute(activeRoute) && !activeElectionProfile && activeCoordProfile
        ? 'koord-dashboard'
        : activeRoute;

  const shared = {
    user: effectiveUser,
    permissions: effectivePermissions,
    refreshKey,
    customLogoUrl,
    notify,
    confirm,
    onDataChanged: handleDataChanged,
    onNavigate: (route: RouteKey) => {
      if (route === 'pengaturan') setSettingsTab('umum');
      setActiveRoute(route);
    },
    openPrintPreview: (doc: PrintDocumentSpec) => setPrintDoc(doc),
    electionUser: activeElectionProfile,
    electionPermissions,
    sheetsConnected: isSheetsConnected,
    onConnectSheets: handleConnectSheetsFromElection,
    onReauthDrive: handleReauthDriveInPlace,
  };

  const showHybridActivationBanner =
    isSheetsConnected &&
    !activeElectionProfile &&
    !dismissInviteBanner &&
    (isBootstrapCandidate || Boolean(pendingInvite));

  return (
    <>
      <Layout
        activeRoute={resolvedRoute}
        onNavigate={shared.onNavigate}
        user={effectiveUser}
        permissions={effectivePermissions}
        syncedAt={syncedAt}
        syncing={syncing}
        onManualSync={handleManualSync}
        darkMode={darkMode}
        onToggleDark={() => setDarkMode((d) => !d)}
        onOpenChangePassword={() => {
          if (isAppsScriptMode) {
            notify('info', 'Kata sandi akun environment dikelola melalui pengaturan server (SUPER_ADMIN_PASSWORD).');
            return;
          }
          setPwError(null);
          setPwOpen(true);
        }}
        onLogout={isSheetsConnected ? () => void handleAppLogout() : () => void handleSignOutGoogle()}
        onJumpToMember={(id) => {
          setJumpMemberId(id);
          setActiveRoute('anggota');
        }}
        customLogoUrl={customLogoUrl}
        sheetsConnected={isSheetsConnected}
        electionUser={activeElectionProfile}
        electionPermissions={electionPermissions}
        coordUser={activeCoordProfile}
        coordPermissions={coordPermissions}
        onConnectSheets={!isSheetsConnected ? handleConnectSheetsFromElection : undefined}
      >
        {isAppsScriptMode && (
          <div className="mb-4 rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] px-4 py-2.5 flex items-center gap-2.5 text-xs text-[#4B5563] dark:text-[#9CA3AF] no-print">
            <ShieldCheck className="h-4 w-4 text-[#C81E2B] shrink-0" />
            <span>
              Mode baca saja via Google Apps Script. Data anggota, pengurus, wilayah, dan log tampil langsung dari server; untuk menambah atau mengubah data, keluar lalu masuk dengan Google Sheets.
            </span>
          </div>
        )}
        {showHybridActivationBanner && (
          <div className="mb-4 rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] px-4 py-3 flex flex-wrap items-center justify-between gap-3 no-print">
            <div className="flex items-center gap-2.5 min-w-0 flex-1 text-sm">
              <ShieldCheck className="h-4 w-4 text-[#C81E2B] shrink-0" />
              <p className="text-xs sm:text-sm text-[#374151] dark:text-[#D1D5DB]">
                {isBootstrapCandidate
                  ? 'Modul BAPILU & Badan Saksi siap diaktifkan. Aktifkan akun Google Anda sebagai Super Administrator awal.'
                  : `Undangan Modul Pemilu ditemukan (${pendingInvite?.role}). Aktifkan untuk membuka menu BAPILU & Pemilu.`}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={electionBusy}
                onClick={() => {
                  const defaultName = pendingInvite?.namaLengkap || effectiveUser.namaLengkap || googleUser?.displayName || '';
                  if (isBootstrapCandidate) void handleBootstrapElectionAdmin(defaultName);
                  else void handleClaimElectionInvite(defaultName);
                }}
                className={`${btnPrimary} text-xs py-1.5 px-3`}
              >
                {electionBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Aktifkan Sekarang
              </button>
              <button
                type="button"
                onClick={() => setDismissInviteBanner(true)}
                className="p-1 text-[#6B7280] hover:text-[#111827] dark:hover:text-white"
                aria-label="Tutup pemberitahuan"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {!activeCoordProfile && !dismissCoordBanner && (coordCanBootstrap || Boolean(coordPendingInvite)) && (
          <div className="mb-4 rounded-lg border border-[#C81E2B]/30 bg-[#FEF2F2]/60 dark:bg-[#2F1518]/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3 no-print">
            <div className="flex items-center gap-2.5 min-w-0 flex-1 text-sm">
              <ShieldCheck className="h-4 w-4 text-[#C81E2B] shrink-0" />
              <p className="text-xs sm:text-sm text-[#374151] dark:text-[#D1D5DB]">
                {coordPendingInvite
                  ? `Undangan Modul Koordinasi & Rapat ditemukan (${coordPendingInvite.role}). Aktifkan untuk mengelola rapat, QR absensi, notulen & tindak lanjut.`
                  : 'Modul Sistem Informasi Koordinasi dan Konsolidasi PSI DPC Cikupa siap diaktifkan untuk akun administrator Anda.'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={coordBusy}
                onClick={() => void handleActivateCoord()}
                className={`${btnPrimary} text-xs py-1.5 px-3`}
              >
                {coordBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Aktifkan Modul Rapat
              </button>
              <button
                type="button"
                onClick={() => setDismissCoordBanner(true)}
                className="p-1 text-[#6B7280] hover:text-[#111827] dark:hover:text-white"
                aria-label="Tutup pemberitahuan"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {isSheetsConnected && resolvedRoute === 'dashboard' && (
          <DashboardPage
            {...shared}
            onFilterAnggotaDesa={(desa) => {
              setJumpDesa(desa);
              setActiveRoute('anggota');
            }}
            onOpenAuditTab={() => {
              setSettingsTab('audit');
              setActiveRoute('pengaturan');
            }}
          />
        )}
        {isSheetsConnected && resolvedRoute === 'anggota' && (
          <AnggotaPage
            {...shared}
            initialDesaFilter={jumpDesa}
            initialOpenMemberId={jumpMemberId}
            onConsumedInitial={() => {
              setJumpDesa(undefined);
              setJumpMemberId(undefined);
            }}
          />
        )}
        {isSheetsConnected && resolvedRoute === 'pengurus-dpc' && <PengurusPage {...shared} tingkat="DPC" />}
        {isSheetsConnected && resolvedRoute === 'pengurus-dprt' && <PengurusPage {...shared} tingkat="DPRt" />}
        {isSheetsConnected && resolvedRoute === 'jabatan' && <JabatanPage {...shared} />}
        {isSheetsConnected && resolvedRoute === 'wilayah' && <WilayahPage {...shared} />}
        {isSheetsConnected && resolvedRoute === 'rapat' && (
          <RapatPage
            {...shared}
            onOpenAbsensi={(idRapat) => {
              setJumpRapatId(idRapat);
              setActiveRoute('absensi');
            }}
          />
        )}
        {isSheetsConnected && resolvedRoute === 'absensi' && (
          <AbsensiPage
            {...shared}
            initialRapatId={jumpRapatId}
            onConsumedInitial={() => setJumpRapatId(undefined)}
          />
        )}
        {isSheetsConnected && resolvedRoute === 'laporan' && <LaporanPage {...shared} />}
        {isSheetsConnected && resolvedRoute === 'import' && <ImportPage {...shared} />}
        {isSheetsConnected && resolvedRoute === 'export' && <ExportPage {...shared} />}
        {isSheetsConnected && resolvedRoute === 'pengguna' && <UsersPage {...shared} />}
        {isSheetsConnected && resolvedRoute === 'log' && <LogsPage {...shared} />}
        {isSheetsConnected && resolvedRoute === 'pengaturan' && spreadsheetInfo && (
          <SettingsPage
            {...shared}
            spreadsheetTitle={spreadsheetInfo.title}
            spreadsheetId={spreadsheetInfo.spreadsheetId}
            initialTab={settingsTab}
            onUpdateCustomLogo={handleUpdateCustomLogo}
            onChangeSpreadsheet={handleOpenSpreadsheetPicker}
          />
        )}

        {/* Election Modules (Firestore) */}
        {resolvedRoute === 'master-pemilu' &&
          (electionPermissions.canViewMasterPemilu && activeElectionProfile ? (
            <MasterPemiluPage {...shared} electionUser={activeElectionProfile} electionPermissions={electionPermissions} />
          ) : (
            <EmptyState title="Akses Terbatas" description="Aktifkan akses Modul Pemilu terlebih dahulu untuk membuka Master Pemilu." />
          ))}
        {resolvedRoute === 'akses-pemilu' &&
          (electionPermissions.canManageElectionUsers && activeElectionProfile ? (
            <AksesPemiluPage {...shared} electionUser={activeElectionProfile} electionPermissions={electionPermissions} />
          ) : (
            <EmptyState title="Akses Terbatas" description="Halaman manajemen 12 role hanya dapat diakses oleh Super Administrator atau Administrator Partai." />
          ))}
        {resolvedRoute === 'audit-pemilu' &&
          (electionPermissions.canViewAuditLogs && activeElectionProfile ? (
            <AuditPemiluPage {...shared} electionUser={activeElectionProfile} electionPermissions={electionPermissions} />
          ) : (
            <EmptyState title="Akses Terbatas" description="Halaman audit & skema pemilu hanya tersedia untuk Administrator, Auditor, atau Ketua BAPILU." />
          ))}

        {/* Coordination & Meeting Management Modules (Firestore) */}
        {resolvedRoute === 'koord-dashboard' && activeCoordProfile && (
          <KoordinasiDashboardPage
            coordUser={activeCoordProfile}
            onNavigateMeetings={() => setActiveRoute('koord-rapat')}
            onNavigateTasks={() => setActiveRoute('koord-tindak-lanjut')}
            onNavigateStructure={() => setActiveRoute('koord-struktur')}
            notify={notify}
          />
        )}
        {resolvedRoute === 'koord-struktur' && activeCoordProfile && (
          <StrukturOrganisasiPage coordUser={activeCoordProfile} notify={notify} confirm={confirm} />
        )}
        {resolvedRoute === 'koord-rapat' && activeCoordProfile && (
          <ManajemenRapatPage
            coordUser={activeCoordProfile}
            autoOpenMeetingId={autoOpenMeetingId}
            onClearAutoOpen={() => {
              setAutoOpenMeetingId(undefined);
              try {
                const url = new URL(window.location.href);
                url.searchParams.delete('checkin');
                url.searchParams.delete('code');
                window.history.replaceState({}, '', url.toString());
              } catch {
                // ignore
              }
            }}
            openPrintPreview={shared.openPrintPreview}
            notify={notify}
            confirm={confirm}
          />
        )}
        {resolvedRoute === 'koord-tindak-lanjut' && activeCoordProfile && (
          <TindakLanjutPage coordUser={activeCoordProfile} openPrintPreview={shared.openPrintPreview} notify={notify} />
        )}
        {resolvedRoute === 'koord-laporan' && activeCoordProfile && (
          <LaporanKoordinasiPage
            coordUser={activeCoordProfile}
            sheetsConnected={isSheetsConnected}
            openPrintPreview={shared.openPrintPreview}
            notify={notify}
          />
        )}
        {resolvedRoute === 'koord-akses' && activeCoordProfile && (
          <AksesKoordinasiPage coordUser={activeCoordProfile} notify={notify} confirm={confirm} />
        )}
      </Layout>

      {/* Change Password Modal (SIMO Sheets only) */}
      {isSheetsConnected && (
        <Modal
          open={pwOpen}
          title="Ganti Kata Sandi"
          onClose={() => setPwOpen(false)}
          maxWidth="max-w-sm"
          footer={
            <>
              <button type="button" onClick={() => setPwOpen(false)} className={btnSecondary}>Batal</button>
              <button type="submit" form="pw-form" className={btnPrimary}>Simpan</button>
            </>
          }
        >
          <form id="pw-form" onSubmit={handleChangePasswordSubmit} className="space-y-3">
            {pwError && <ErrorBanner message={pwError} />}
            <div>
              <label className={labelClass}>Kata Sandi Saat Ini *</label>
              <input type="password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>Kata Sandi Baru (min. 8 karakter) *</label>
              <input type="password" required minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className={inputClass} />
            </div>
          </form>
        </Modal>
      )}

      <PrintPreviewModal
        doc={printDoc}
        customLogoUrl={customLogoUrl}
        onClose={() => setPrintDoc(null)}
        notify={notify}
        sheetsConnected={isSheetsConnected}
      />

      {overlays}
    </>
  );
}
