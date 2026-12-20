import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Copy,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Loader2,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Vote,
} from 'lucide-react';
import type { ElectionInviteDoc } from '../shared/electionSchema';
import { formatElectionScopeBadge } from '../shared/electionSchema';
import { TARGET_SPREADSHEET_TITLE } from '../shared/schema';
import { PsiLogo } from './PsiLogo';
import { PWAInstallButton } from './PWAInstallButton';
import { ErrorBanner, btnPrimary, btnSecondary, inputClass, labelClass } from './UiPrimitives';

export interface DriveSpreadsheetCandidate {
  spreadsheetId: string;
  name: string;
  modifiedTime: string;
  ownerName: string;
  shared: boolean;
  sheetCount?: number;
  matchedVillageCount?: number;
  matchedCoreCount?: number;
  isMatch: boolean;
  isExactTarget?: boolean;
  matchScore: number;
}

export interface UnconvertedExcelFile {
  id: string;
  name: string;
  modifiedTime: string;
}

export type DriveScopeIssue = 'none' | 'drive_scope' | 'sheets_scope' | 'drive_disabled';

export interface SpreadsheetDiscoveryResult {
  recommendedId: string | null;
  autoConnect: boolean;
  files: DriveSpreadsheetCandidate[];
  excelCandidates: UnconvertedExcelFile[];
  reason: 'single_match' | 'multiple_matches' | 'no_match' | 'empty';
}

function formatModifiedDate(iso: string): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

function GoogleGIcon() {
  return (
    <svg viewBox="0 0 48 48" className="h-5 w-5 shrink-0" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

export function SignedOutLanding({
  onSignIn,
  isSigningIn,
  onSignInElectionOnly,
  isSigningInElection,
  appsScriptStatus = 'none',
  onDirectLogin,
  directLoginBusy = false,
  directLoginError = null,
  onOpenAppsScriptLogin,
  notice,
  customLogoUrl,
}: {
  onSignIn: () => void;
  isSigningIn: boolean;
  onSignInElectionOnly?: () => void;
  isSigningInElection?: boolean;
  appsScriptStatus?: 'none' | 'needs_admin_secret' | 'ready';
  onDirectLogin?: (username: string, password: string) => void;
  directLoginBusy?: boolean;
  directLoginError?: string | null;
  onOpenAppsScriptLogin?: () => void;
  notice: string | null;
  customLogoUrl?: string | null;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);

  const isDirectReady = appsScriptStatus === 'ready' && Boolean(onDirectLogin);
  const anyBusy = isSigningIn || isSigningInElection || directLoginBusy;

  const handleDirectSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!onDirectLogin || !username.trim() || !password) return;
    onDirectLogin(username.trim(), password);
  };

  return (
    <div className="min-h-screen bg-[#F8F9FA] dark:bg-[#0D0F12] flex items-center justify-center p-6">
      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
        <div className="lg:col-span-7 space-y-6">
          <div className="flex items-center gap-4">
            <PsiLogo variant="full" customLogoUrl={customLogoUrl} />
          </div>
          <div className="space-y-3">
            <p className="text-sm font-medium text-[#C81E2B] dark:text-[#F87171]">
              DPC Kecamatan Cikupa · Kabupaten Tangerang
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#111827] dark:text-[#F3F4F6] leading-[1.15]">
              Sistem Informasi Manajemen Organisasi
            </h1>
            <p className="text-base text-[#4B5563] dark:text-[#9CA3AF] leading-relaxed max-w-xl">
              Platform administrasi terpadu untuk mengelola keanggotaan 14 desa/kelurahan, struktur pengurus DPC dan DPRt, jadwal rapat, absensi, laporan resmi, serta audit data langsung pada database organisasi.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-[#E4E7EC] dark:border-[#262B35]">
            <div>
              <p className="font-mono text-lg font-semibold text-[#111827] dark:text-[#F3F4F6] tabular-nums">27 Sheet</p>
              <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">Mendukung penuh struktur inti dan 14 wilayah Cikupa</p>
            </div>
            <div>
              <p className="font-mono text-lg font-semibold text-[#111827] dark:text-[#F3F4F6] tabular-nums">5 Peran</p>
              <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">Hak akses bertingkat diverifikasi di sisi server</p>
            </div>
            <div>
              <p className="font-mono text-lg font-semibold text-[#111827] dark:text-[#F3F4F6] tabular-nums">Data Asli</p>
              <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">Langsung terhubung ke Google Sheets tanpa data tiruan</p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-6 sm:p-8 space-y-5">
            {isDirectReady ? (
              <>
                <div>
                  <h2 className="font-display text-xl font-semibold text-[#111827] dark:text-[#F3F4F6]">
                    Masuk ke SIMO PSI
                  </h2>
                  <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] mt-1 leading-relaxed">
                    Masuk langsung menggunakan <strong>username</strong> dan <strong>kata sandi</strong> tanpa login Google atau konfigurasi email.
                  </p>
                </div>

                {(directLoginError || notice) && (
                  <ErrorBanner message={directLoginError || notice || ''} />
                )}

                <form onSubmit={handleDirectSubmit} className="space-y-3.5">
                  <div>
                    <label htmlFor="landing-user" className={labelClass}>Username</label>
                    <input
                      id="landing-user"
                      type="text"
                      required
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="Masukkan username"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="landing-pass" className={labelClass}>Kata Sandi</label>
                    <div className="relative">
                      <input
                        id="landing-pass"
                        type={showPass ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Masukkan kata sandi"
                        className={`${inputClass} pr-10`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPass((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#111827] dark:hover:text-white p-1"
                        aria-label={showPass ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                      >
                        {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                  <button type="submit" disabled={anyBusy} className={`${btnPrimary} w-full mt-1`}>
                    {directLoginBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                    <span>{directLoginBusy ? 'Memverifikasi...' : 'Masuk'}</span>
                  </button>
                </form>

                <p className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF] leading-snug text-center">
                  Terhubung ke server Google Apps Script (mode baca saja).
                </p>

                <div className="space-y-2 pt-1">
                  <div className="relative flex items-center justify-center">
                    <span className="w-full border-t border-[#E4E7EC] dark:border-[#262B35]" />
                    <span className="px-2.5 text-[11px] text-[#6B7280] dark:text-[#9CA3AF] bg-white dark:bg-[#14171C] whitespace-nowrap">
                      opsi koneksi lain
                    </span>
                    <span className="w-full border-t border-[#E4E7EC] dark:border-[#262B35]" />
                  </div>
                  <button
                    type="button"
                    onClick={onSignIn}
                    disabled={anyBusy}
                    className={`${btnSecondary} w-full text-xs py-2`}
                  >
                    {isSigningIn ? <Loader2 className="h-4 w-4 animate-spin text-[#C81E2B]" /> : <GoogleGIcon />}
                    <span>{isSigningIn ? 'Menghubungkan...' : 'Hubungkan Google Sheets (Mode Edit)'}</span>
                  </button>
                  {onSignInElectionOnly && (
                    <button
                      type="button"
                      onClick={onSignInElectionOnly}
                      disabled={anyBusy}
                      className={`${btnSecondary} w-full text-xs py-2`}
                    >
                      {isSigningInElection ? <Loader2 className="h-4 w-4 animate-spin text-[#C81E2B]" /> : <Vote className="h-4 w-4 text-[#C81E2B]" />}
                      <span>{isSigningInElection ? 'Memverifikasi...' : 'Modul Pemilu (Saksi / BAPILU)'}</span>
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                <div>
                  <h2 className="font-display text-xl font-semibold text-[#111827] dark:text-[#F3F4F6]">
                    Hubungkan Google Sheets
                  </h2>
                  <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] mt-1 leading-relaxed">
                    Masuk dengan akun Google yang memiliki akses ke spreadsheet <strong className="font-medium text-[#111827] dark:text-[#F3F4F6]">{TARGET_SPREADSHEET_TITLE}</strong>. Aplikasi akan menemukannya dan menghubungkan langsung secara otomatis.
                  </p>
                </div>

                {notice && <ErrorBanner message={notice} />}

                <button
                  type="button"
                  onClick={onSignIn}
                  disabled={anyBusy}
                  className="gsi-material-button w-full"
                >
                  {isSigningIn ? <Loader2 className="h-5 w-5 animate-spin text-[#C81E2B]" /> : <GoogleGIcon />}
                  <span>{isSigningIn ? 'Menghubungkan...' : 'Sign in with Google'}</span>
                </button>

                {onSignInElectionOnly && (
                  <div className="space-y-2">
                    <div className="relative flex items-center justify-center">
                      <span className="w-full border-t border-[#E4E7EC] dark:border-[#262B35]" />
                      <span className="px-2.5 text-[11px] text-[#6B7280] dark:text-[#9CA3AF] bg-white dark:bg-[#14171C] whitespace-nowrap">
                        atau tim pemilu / koordinasi rapat
                      </span>
                      <span className="w-full border-t border-[#E4E7EC] dark:border-[#262B35]" />
                    </div>
                    <button
                      type="button"
                      onClick={onSignInElectionOnly}
                      disabled={anyBusy}
                      className={`${btnSecondary} w-full py-2.5`}
                    >
                      {isSigningInElection ? <Loader2 className="h-4 w-4 animate-spin text-[#C81E2B]" /> : <Vote className="h-4 w-4 text-[#C81E2B]" />}
                      <span>{isSigningInElection ? 'Memverifikasi...' : 'Masuk Modul Pemilu / Koordinasi Rapat'}</span>
                    </button>
                    <p className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF] leading-snug text-center">
                      Untuk Saksi TPS, tim BAPILU, serta pengurus undangan Koordinasi &amp; Rapat tanpa perlu akses file Google Sheets.
                    </p>
                  </div>
                )}

                {appsScriptStatus === 'needs_admin_secret' ? (
                  <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-[#F8F9FA] dark:bg-[#1C2028] px-3 py-2 text-[11px] text-[#4B5563] dark:text-[#9CA3AF] leading-snug">
                    URL Apps Script terdeteksi di server. Tambahkan <span className="font-mono">SUPER_ADMIN_USERNAME</span> dan <span className="font-mono">SUPER_ADMIN_PASSWORD</span> di pengaturan server agar login langsung cukup username &amp; kata sandi tanpa Google/email.
                  </div>
                ) : (
                  <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-[#F8F9FA] dark:bg-[#1C2028] px-3 py-2 text-[11px] text-[#4B5563] dark:text-[#9CA3AF] leading-snug">
                    Ingin login cukup dengan <strong>username &amp; kata sandi</strong> tanpa akun Google/email? Atur <span className="font-mono">APPS_SCRIPT_URL</span>, <span className="font-mono">SUPER_ADMIN_USERNAME</span>, dan <span className="font-mono">SUPER_ADMIN_PASSWORD</span> di Environment Variables / Secrets server.
                  </div>
                )}

                {onOpenAppsScriptLogin && appsScriptStatus === 'ready' && (
                  <button
                    type="button"
                    onClick={onOpenAppsScriptLogin}
                    disabled={anyBusy}
                    className={`${btnSecondary} w-full py-2.5`}
                  >
                    <Database className="h-4 w-4 text-[#C81E2B]" />
                    <span>Masuk via Apps Script</span>
                  </button>
                )}
              </>
            )}

            <div className="pt-4 border-t border-[#E4E7EC] dark:border-[#262B35] space-y-3 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
              <PWAInstallButton variant="card" />
              <div className="space-y-1.5">
                {isDirectReady ? (
                  <p>Kredensial diverifikasi di sisi server tanpa disimpan di penyimpanan browser.</p>
                ) : (
                  <>
                    <p>Layanan yang diakses: Google Drive (melihat daftar spreadsheet untuk menghubungkan database secara otomatis) dan Google Sheets (membaca serta memperbarui data atas izin Anda).</p>
                    <p>Kredensial tidak disimpan di penyimpanan browser dan setiap perubahan data selalu meminta konfirmasi.</p>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function AutoConnectingScreen({
  googleEmail,
  onCancelAutoConnect,
  onSignOutGoogle,
  customLogoUrl,
}: {
  googleEmail: string;
  onCancelAutoConnect: () => void;
  onSignOutGoogle: () => void;
  customLogoUrl?: string | null;
}) {
  return (
    <div className="min-h-screen bg-[#F8F9FA] dark:bg-[#0D0F12] flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-8 text-center space-y-5">
        <div className="flex justify-center">
          <PsiLogo variant="mark" className="h-14 w-14" customLogoUrl={customLogoUrl} />
        </div>
        <div className="space-y-2">
          <div className="inline-flex items-center justify-center gap-2 text-[#111827] dark:text-[#F3F4F6]">
            <Loader2 className="h-5 w-5 animate-spin text-[#C81E2B]" />
            <h1 className="font-display text-lg font-bold">Menghubungkan Database</h1>
          </div>
          <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] leading-relaxed">
            Mencari dan menghubungkan langsung ke <strong className="font-medium text-[#111827] dark:text-[#F3F4F6]">{TARGET_SPREADSHEET_TITLE}</strong>...
          </p>
        </div>
        <div className="pt-4 border-t border-[#E4E7EC] dark:border-[#262B35] flex items-center justify-between gap-3 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
          <span className="truncate">{googleEmail}</span>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onCancelAutoConnect}
              className="hover:text-[#111827] dark:hover:text-white whitespace-nowrap"
            >
              Pilih Manual
            </button>
            <button
              type="button"
              onClick={onSignOutGoogle}
              className="hover:text-[#111827] dark:hover:text-white inline-flex items-center gap-1 whitespace-nowrap"
            >
              <LogOut className="h-3.5 w-3.5" />
              Ganti Akun
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function SpreadsheetConnectScreen({
  googleEmail,
  savedSpreadsheetId,
  discovery,
  discoveryLoading,
  scopeIssue,
  isReauthing,
  connectingId,
  creating,
  error,
  onSelectSpreadsheet,
  onRefreshDrive,
  onSearchDrive,
  onReauthDrive,
  onCreateNew,
  onSignOutGoogle,
  onEnterElectionOnly,
  electionReadyLabel,
  customLogoUrl,
  projectNumber,
}: {
  googleEmail: string;
  savedSpreadsheetId: string;
  discovery: SpreadsheetDiscoveryResult | null;
  discoveryLoading: boolean;
  scopeIssue: DriveScopeIssue;
  isReauthing: boolean;
  connectingId: string | null;
  creating: boolean;
  error: string | null;
  onSelectSpreadsheet: (spreadsheetId: string) => void;
  onRefreshDrive: () => void;
  onSearchDrive: (query: string) => void;
  onReauthDrive: () => void;
  onCreateNew: (title: string) => void;
  onSignOutGoogle: () => void;
  onEnterElectionOnly?: () => void;
  electionReadyLabel?: string;
  customLogoUrl?: string | null;
  projectNumber?: string;
}) {
  const [search, setSearch] = useState('');
  const [manualInput, setManualInput] = useState(savedSpreadsheetId);
  const [showManualFallback, setShowManualFallback] = useState(false);
  const [newTitle, setNewTitle] = useState<string>(TARGET_SPREADSHEET_TITLE);
  const [mode, setMode] = useState<'drive' | 'create'>('drive');
  const prevSearchRef = useRef('');
  const onSearchDriveRef = useRef(onSearchDrive);

  useEffect(() => {
    onSearchDriveRef.current = onSearchDrive;
  }, [onSearchDrive]);

  useEffect(() => {
    if (mode !== 'drive' || scopeIssue !== 'none') return;
    const trimmed = search.trim();
    if (prevSearchRef.current === trimmed) return;
    const timer = setTimeout(() => {
      prevSearchRef.current = trimmed;
      onSearchDriveRef.current(trimmed);
    }, 300);
    return () => clearTimeout(timer);
  }, [search, mode, scopeIssue]);

  const handleRefresh = () => {
    prevSearchRef.current = '';
    if (search) {
      setSearch('');
    }
    onRefreshDrive();
  };

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = manualInput.trim();
    if (!trimmed) return;
    onSelectSpreadsheet(trimmed);
  };

  const handleCreateSubmit = (e: FormEvent) => {
    e.preventDefault();
    onCreateNew(newTitle);
  };

  const files = discovery?.files ?? [];
  const excelCandidates = discovery?.excelCandidates ?? [];
  const isBusyAny = Boolean(connectingId) || creating || isReauthing;

  const statusHint = (() => {
    if (search.trim()) return null;
    if (discovery?.reason === 'multiple_matches') {
      return 'Ditemukan beberapa spreadsheet database PSI DPC Cikupa. Pilih satu untuk dihubungkan — aplikasi akan mengingatnya secara otomatis.';
    }
    if (discovery?.reason === 'no_match') {
      return `File "${TARGET_SPREADSHEET_TITLE}" belum ditemukan otomatis di akun Google ini. Pilih spreadsheet dari daftar di bawah atau tempel tautan spreadsheet secara langsung.`;
    }
    if (discovery?.reason === 'empty') {
      return `File "${TARGET_SPREADSHEET_TITLE}" belum ditemukan di Google Drive akun ini. Pastikan login dengan akun Google yang tepat, tempel tautan spreadsheet, atau buat database baru.`;
    }
    return 'Pilih spreadsheet database dari Google Drive Anda tanpa perlu menempelkan tautan.';
  })();

  return (
    <div className="min-h-screen bg-[#F8F9FA] dark:bg-[#0D0F12] flex items-center justify-center p-6">
      <div className="w-full max-w-xl rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-6 sm:p-8 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <PsiLogo variant="mark" className="h-11 w-11 shrink-0" customLogoUrl={customLogoUrl} />
            <div className="min-w-0">
              <h1 className="font-display text-lg font-bold text-[#111827] dark:text-[#F3F4F6]">
                Pilih Database Google Sheets
              </h1>
              <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] truncate">
                Terhubung sebagai {googleEmail}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onSignOutGoogle}
            className="text-xs text-[#6B7280] hover:text-[#111827] dark:hover:text-white inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <LogOut className="h-3.5 w-3.5" />
            Ganti Akun
          </button>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#F2F4F7] dark:bg-[#1C2028]">
          <button
            type="button"
            onClick={() => setMode('drive')}
            className={`flex-1 py-2 px-3 text-xs font-medium rounded-md transition-colors ${
              mode === 'drive'
                ? 'bg-white dark:bg-[#14171C] text-[#111827] dark:text-[#F3F4F6] shadow-sm'
                : 'text-[#6B7280] hover:text-[#111827] dark:hover:text-white'
            }`}
          >
            Google Drive Saya
          </button>
          <button
            type="button"
            onClick={() => setMode('create')}
            className={`flex-1 py-2 px-3 text-xs font-medium rounded-md transition-colors ${
              mode === 'create'
                ? 'bg-white dark:bg-[#14171C] text-[#111827] dark:text-[#F3F4F6] shadow-sm'
                : 'text-[#6B7280] hover:text-[#111827] dark:hover:text-white'
            }`}
          >
            Buat Database Baru
          </button>
        </div>

        {error && <ErrorBanner message={error} />}

        {mode === 'drive' ? (
          scopeIssue !== 'none' ? (
            <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-[#F8F9FA] dark:bg-[#1C2028] p-5 text-center space-y-3">
              <p className="text-sm font-medium text-[#111827] dark:text-[#F3F4F6]">
                {scopeIssue === 'drive_disabled'
                  ? 'Google Drive API Belum Aktif'
                  : scopeIssue === 'sheets_scope'
                    ? 'Izin Google Sheets Diperlukan'
                    : 'Izin Daftar Google Drive Diperlukan'}
              </p>
              <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] leading-relaxed">
                {scopeIssue === 'drive_disabled'
                  ? 'Layanan Google Drive API perlu diaktifkan satu kali langsung di Google Cloud Console milik Anda (tidak dapat diaktifkan otomatis tanpa akses konsol). Buka tombol di bawah, klik Aktifkan (Enable), tunggu sekitar 1 menit, lalu klik Coba Lagi.'
                  : scopeIssue === 'sheets_scope'
                    ? 'Aplikasi membutuhkan izin Google Sheets untuk membaca database Anda. Klik tombol di bawah, lalu pastikan kotak izin Google Sheets dan Google Drive keduanya dicentang.'
                    : 'Agar aplikasi dapat menemukan dan menghubungkan spreadsheet database Anda secara otomatis, klik tombol di bawah lalu pastikan kotak izin Google Drive dan Google Sheets keduanya dicentang.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {scopeIssue === 'drive_disabled' ? (
                  <>
                    <a
                      href={(() => {
                        const safeProject = (projectNumber ?? '').replace(/[^a-zA-Z0-9-]/g, '');
                        return safeProject
                          ? `https://console.cloud.google.com/apis/api/drive.googleapis.com/overview?project=${encodeURIComponent(safeProject)}`
                          : 'https://console.cloud.google.com/apis/library/drive.googleapis.com';
                      })()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={btnPrimary}
                    >
                      <ExternalLink className="h-4 w-4" />
                      <span>Aktifkan Google Drive API</span>
                    </a>
                    <button
                      type="button"
                      onClick={handleRefresh}
                      disabled={discoveryLoading || isBusyAny}
                      className={btnSecondary}
                    >
                      <RefreshCw className={`h-4 w-4 ${discoveryLoading ? 'animate-spin' : ''}`} />
                      <span>Coba Lagi</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={onReauthDrive}
                    disabled={isReauthing || isBusyAny}
                    className="gsi-material-button w-full sm:w-auto"
                  >
                    {isReauthing ? <Loader2 className="h-5 w-5 animate-spin text-[#C81E2B]" /> : <GoogleGIcon />}
                    <span>{isReauthing ? 'Menghubungkan...' : 'Izinkan Akses Google'}</span>
                  </button>
                )}
              </div>
              {scopeIssue !== 'sheets_scope' && (
                <div className="pt-3 border-t border-[#E4E7EC] dark:border-[#262B35] text-left">
                  {scopeIssue === 'drive_disabled' ? (
                    <p className="text-xs text-[#4B5563] dark:text-[#9CA3AF] text-center">
                      Atau langsung masuk sekarang dengan menempelkan tautan spreadsheet satu kali (tersimpan otomatis untuk login berikutnya tanpa Google Drive API):
                    </p>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowManualFallback((v) => !v)}
                      className="w-full text-center text-xs font-medium text-[#4B5563] dark:text-[#9CA3AF] hover:text-[#111827] dark:hover:text-white"
                    >
                      {showManualFallback ? 'Sembunyikan opsi manual' : 'Atau hubungkan dengan tautan spreadsheet (sementara)'}
                    </button>
                  )}
                  {(scopeIssue === 'drive_disabled' || showManualFallback) && (
                    <form onSubmit={handleManualSubmit} className="mt-3 flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={manualInput}
                        onChange={(e) => setManualInput(e.target.value)}
                        placeholder="Tempel tautan atau ID Google Sheets..."
                        aria-label="Tautan atau ID Google Sheets"
                        className={`${inputClass} flex-1`}
                      />
                      <button
                        type="submit"
                        disabled={!manualInput.trim() || isBusyAny}
                        className={`${btnPrimary} shrink-0`}
                      >
                        {connectingId ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                        Hubungkan
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3.5">
              {statusHint && (
                <p className="text-xs text-[#4B5563] dark:text-[#9CA3AF] leading-relaxed">
                  {statusHint}
                </p>
              )}

              {!search.trim() && excelCandidates.length > 0 && (
                <div className="rounded-lg border border-[#FCD34D] dark:border-[#854D0E] bg-[#FFFBEB] dark:bg-[#2A1F0B] p-3 text-xs text-[#92400E] dark:text-[#FDE68A] leading-relaxed">
                  Ditemukan file Excel di Drive Anda ({excelCandidates.map((e) => e.name).join(', ')}). Buka file tersebut di Google Drive lalu pilih <strong>File → Simpan sebagai Google Sheets</strong>, kemudian tekan tombol muat ulang.
                </div>
              )}

              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="h-4 w-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Cari nama spreadsheet di Google Drive..."
                    aria-label="Cari spreadsheet di Google Drive"
                    className={`${inputClass} pl-9`}
                  />
                </div>
                <button
                  type="button"
                  onClick={handleRefresh}
                  disabled={discoveryLoading || isBusyAny}
                  title="Muat ulang daftar Google Drive"
                  aria-label="Muat ulang daftar Google Drive"
                  className={`${btnSecondary} px-3 shrink-0`}
                >
                  <RefreshCw className={`h-4 w-4 ${discoveryLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>

              <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] overflow-hidden">
                {discoveryLoading && files.length === 0 ? (
                  <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                    <Loader2 className="h-5 w-5 animate-spin text-[#C81E2B]" />
                    <span>Memuat daftar spreadsheet dari Google Drive...</span>
                  </div>
                ) : files.length === 0 ? (
                  <div className="py-8 px-4 text-center space-y-3">
                    <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                      {search.trim()
                        ? 'Tidak ada spreadsheet yang cocok dengan kata kunci tersebut.'
                        : 'Tidak ada file Google Sheets yang ditemukan di Google Drive Anda.'}
                    </p>
                    {!search.trim() && (
                      <button
                        type="button"
                        onClick={() => setMode('create')}
                        className={btnPrimary}
                      >
                        <Plus className="h-4 w-4" />
                        Buat Database Baru
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="max-h-72 overflow-y-auto divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                    {files.map((file) => {
                      const isConnecting = connectingId === file.spreadsheetId;
                      const isSaved = savedSpreadsheetId === file.spreadsheetId;
                      const mod = formatModifiedDate(file.modifiedTime);
                      return (
                        <button
                          key={file.spreadsheetId}
                          type="button"
                          disabled={isBusyAny}
                          onClick={() => onSelectSpreadsheet(file.spreadsheetId)}
                          className="w-full px-3.5 py-3 text-left flex items-center gap-3 hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028] transition-colors disabled:opacity-60"
                        >
                          <FileSpreadsheet
                            className={`h-5 w-5 shrink-0 ${
                              file.isExactTarget || file.isMatch
                                ? 'text-[#C81E2B] dark:text-[#F87171]'
                                : 'text-[#6B7280] dark:text-[#9CA3AF]'
                            }`}
                          />
                          <div className="min-w-0 flex-1">
                            <p
                              className="text-sm font-medium text-[#111827] dark:text-[#F3F4F6] truncate"
                              title={file.name}
                            >
                              {file.name}
                            </p>
                            <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] mt-0.5 truncate tabular-nums">
                              {file.isExactTarget ? (
                                <span className="text-[#C81E2B] dark:text-[#F87171] font-medium">
                                  Database Utama{typeof file.matchedVillageCount === 'number' && file.matchedVillageCount > 0 ? ` · ${file.matchedVillageCount}/14 wilayah` : ''}
                                  {' · '}
                                </span>
                              ) : file.isMatch ? (
                                <span className="text-[#C81E2B] dark:text-[#F87171] font-medium">
                                  Cocok{typeof file.matchedVillageCount === 'number' && file.matchedVillageCount > 0 ? ` · ${file.matchedVillageCount}/14 wilayah` : ''}
                                  {' · '}
                                </span>
                              ) : null}
                              {isSaved && (
                                <span className="text-[#111827] dark:text-[#E5E7EB] font-medium">
                                  Terakhir digunakan ·{' '}
                                </span>
                              )}
                              {mod ? `Diubah ${mod}` : 'Google Sheets'}
                              {file.shared ? ' · Dibagikan' : ''}
                            </p>
                          </div>
                          {isConnecting ? (
                            <Loader2 className="h-4 w-4 animate-spin text-[#C81E2B] shrink-0" />
                          ) : (
                            <ChevronRight className="h-4 w-4 text-[#9CA3AF] shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="pt-1">
                {!error && (
                  <button
                    type="button"
                    onClick={() => setShowManualFallback((v) => !v)}
                    className="w-full text-center text-xs font-medium text-[#4B5563] dark:text-[#9CA3AF] hover:text-[#111827] dark:hover:text-white"
                  >
                    {showManualFallback ? 'Sembunyikan input tautan manual' : 'Atau hubungkan dengan tautan / ID Google Sheets'}
                  </button>
                )}
                {(showManualFallback || Boolean(error)) && (
                  <form onSubmit={handleManualSubmit} className="mt-2.5 flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={manualInput}
                      onChange={(e) => setManualInput(e.target.value)}
                      placeholder="Tempel tautan atau ID Google Sheets..."
                      aria-label="Tautan atau ID Google Sheets"
                      className={`${inputClass} flex-1`}
                    />
                    <button
                      type="submit"
                      disabled={!manualInput.trim() || isBusyAny}
                      className={`${btnPrimary} shrink-0`}
                    >
                      {connectingId ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                      Hubungkan
                    </button>
                  </form>
                )}
              </div>
            </div>
          )
        ) : (
          <form onSubmit={handleCreateSubmit} className="space-y-4">
            <div>
              <label htmlFor="new-title" className={labelClass}>
                Nama Spreadsheet Database Baru
              </label>
              <input
                id="new-title"
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                className={inputClass}
              />
              <p className="mt-1.5 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                Akan membuat spreadsheet privat baru berisi seluruh sheet inti, 14 sheet desa/kelurahan Kecamatan Cikupa, rumus rekap DASHBOARD, dan 3 sheet pendukung audit (tanpa data anggota contoh). Anda dapat mengimpor file .xlsx asli setelah masuk.
              </p>
            </div>

            <button type="submit" disabled={isBusyAny} className={`${btnPrimary} w-full`}>
              {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Buat Spreadsheet Database
            </button>
          </form>
        )}

        {onEnterElectionOnly && (
          <div className="pt-4 border-t border-[#E4E7EC] dark:border-[#262B35] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
              {electionReadyLabel || 'Akses Modul Pemilu / Koordinasi & Rapat siap digunakan tanpa menghubungkan Sheets.'}
            </p>
            <button
              type="button"
              onClick={onEnterElectionOnly}
              className={`${btnSecondary} text-xs py-1.5 px-3 whitespace-nowrap shrink-0`}
            >
              <Vote className="h-3.5 w-3.5 text-[#C81E2B]" />
              Buka Modul
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function AppLoginScreen({
  spreadsheetInfo,
  busy,
  error,
  onLogin,
  onBootstrap,
  onRegister,
  onBackToSpreadsheet,
  onSignOutGoogle,
  onEnterElectionOnly,
  hasGoogleSession = true,
  googleEmail,
  customLogoUrl,
  onClearError,
}: {
  spreadsheetInfo: {
    spreadsheetId: string;
    title: string;
    sheetCount: number;
    matchedVillageCount: number;
    anggotaCount: number;
    needsBootstrap: boolean;
    isAppsScript?: boolean;
  };
  busy: boolean;
  error: string | null;
  onLogin: (username: string, password: string) => void;
  onBootstrap: (namaLengkap: string, username: string, password: string) => void;
  onRegister?: (namaLengkap: string, username: string, password: string) => void;
  onBackToSpreadsheet: () => void;
  onSignOutGoogle: () => void;
  onEnterElectionOnly?: () => void;
  hasGoogleSession?: boolean;
  googleEmail?: string;
  customLogoUrl?: string | null;
  onClearError?: () => void;
}) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [namaLengkap, setNamaLengkap] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const canRegister = !spreadsheetInfo.needsBootstrap && !spreadsheetInfo.isAppsScript && Boolean(onRegister) && hasGoogleSession;
  const isRegisterMode = canRegister && mode === 'register';
  const showNewAccountFields = spreadsheetInfo.needsBootstrap || isRegisterMode;

  useEffect(() => {
    if (!canRegister && mode === 'register') {
      setMode('login');
    }
  }, [canRegister, mode]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (spreadsheetInfo.needsBootstrap || isRegisterMode) {
      if (namaLengkap.trim().length < 2) {
        setLocalError('Nama lengkap minimal 2 karakter.');
        return;
      }
      const cleanUser = username.replace(/[\u200B-\u200D\uFEFF]/g, '').trim().replace(/^@+/, '').trim();
      if (cleanUser.length < 3 || !/^[a-zA-Z0-9._-]+$/.test(cleanUser)) {
        setLocalError('Username minimal 3 karakter (huruf, angka, titik, underscore, atau strip).');
        return;
      }
      if (password.length < 8) {
        setLocalError('Kata sandi minimal 8 karakter.');
        return;
      }
      if (password !== confirmPassword) {
        setLocalError('Konfirmasi kata sandi tidak cocok.');
        return;
      }
      if (spreadsheetInfo.needsBootstrap) {
        onBootstrap(namaLengkap.trim(), cleanUser, password);
      } else if (onRegister) {
        onRegister(namaLengkap.trim(), cleanUser, password);
      }
    } else {
      const cleanLogin = username.replace(/[\u200B-\u200D\uFEFF]/g, '').trim().replace(/^@+/, '').trim();
      onLogin(cleanLogin, password);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F9FA] dark:bg-[#0D0F12] flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-6 sm:p-8 space-y-5">
        <div className="flex flex-col items-center text-center space-y-2">
          <PsiLogo variant="mark" className="h-14 w-14" customLogoUrl={customLogoUrl} />
          <h1 className="font-display text-xl font-bold text-[#111827] dark:text-[#F3F4F6]">
            {spreadsheetInfo.needsBootstrap
              ? 'Buat Akun Super Admin Awal'
              : isRegisterMode
                ? 'Daftar Akun SIMO PSI'
                : 'Masuk ke SIMO PSI'}
          </h1>
          <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
            {spreadsheetInfo.title}
          </p>
          <p className="text-xs text-[#4B5563] dark:text-[#9CA3AF] tabular-nums">
            {spreadsheetInfo.isAppsScript
              ? 'Koneksi server Google Apps Script · Mode baca saja'
              : `${spreadsheetInfo.sheetCount} sheet · ${spreadsheetInfo.matchedVillageCount}/14 wilayah · ${spreadsheetInfo.anggotaCount} anggota master`}
          </p>
        </div>

        {canRegister && (
          <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#F2F4F7] dark:bg-[#1C2028] border border-[#E4E7EC] dark:border-[#262B35]">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setLocalError(null);
                onClearError?.();
              }}
              className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                mode === 'login'
                  ? 'bg-white dark:bg-[#14171C] text-[#111827] dark:text-[#F3F4F6] shadow-xs'
                  : 'text-[#6B7280] dark:text-[#9CA3AF] hover:text-[#111827] dark:hover:text-white'
              }`}
            >
              Masuk
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setLocalError(null);
                onClearError?.();
              }}
              className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                mode === 'register'
                  ? 'bg-white dark:bg-[#14171C] text-[#111827] dark:text-[#F3F4F6] shadow-xs'
                  : 'text-[#6B7280] dark:text-[#9CA3AF] hover:text-[#111827] dark:hover:text-white'
              }`}
            >
              Daftar Akun
            </button>
          </div>
        )}

        {(localError || error) && <ErrorBanner message={localError || error || ''} />}

        {spreadsheetInfo.needsBootstrap && (
          <div className="p-3 rounded-lg bg-[#F8F9FA] dark:bg-[#1C2028] border border-[#E4E7EC] dark:border-[#262B35] text-xs text-[#4B5563] dark:text-[#D1D5DB] leading-relaxed">
            Sheet <span className="font-mono">USERS</span> masih kosong. Buat akun Super Admin pertama untuk mengaktifkan akses aplikasi. Formulir ini otomatis terkunci setelah akun pertama tersimpan.
          </div>
        )}

        {isRegisterMode && (
          <div className="p-3 rounded-lg bg-[#F8F9FA] dark:bg-[#1C2028] border border-[#E4E7EC] dark:border-[#262B35] text-xs text-[#4B5563] dark:text-[#D1D5DB] leading-relaxed">
            Pendaftaran akan terhubung ke email Google{' '}
            <strong className="font-mono text-[#111827] dark:text-[#F3F4F6] break-all">
              {googleEmail || 'akun aktif Anda'}
            </strong>{' '}
            dengan peran awal <strong>Viewer (baca saja, NIK tersamar)</strong>. Super Admin dapat menaikkan peran &amp; batas wilayah Anda kapan saja.
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {showNewAccountFields && (
            <div>
              <label htmlFor="boot-name" className={labelClass}>Nama Lengkap</label>
              <input
                id="boot-name"
                type="text"
                required
                value={namaLengkap}
                onChange={(e) => setNamaLengkap(e.target.value)}
                placeholder={spreadsheetInfo.needsBootstrap ? 'Nama Ketua / Sekretaris DPC' : 'Nama lengkap Anda'}
                className={inputClass}
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-user" className={labelClass}>
              {showNewAccountFields ? 'Username' : 'Username atau Email Disetujui'}
            </label>
            <input
              id="auth-user"
              type="text"
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={
                showNewAccountFields
                  ? 'contoh: budi.cikupa'
                  : 'admin.cikupa atau nama@gmail.com'
              }
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor="auth-pass" className={labelClass}>Kata Sandi</label>
            <div className="relative">
              <input
                id="auth-pass"
                type={showPass ? 'text' : 'password'}
                required
                autoComplete={showNewAccountFields ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={showNewAccountFields ? 'Minimal 8 karakter' : 'Masukkan kata sandi'}
                className={`${inputClass} pr-10`}
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#111827] dark:hover:text-white p-1"
                aria-label={showPass ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
              >
                {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {showNewAccountFields && (
            <div>
              <label htmlFor="boot-confirm" className={labelClass}>Konfirmasi Kata Sandi</label>
              <input
                id="boot-confirm"
                type={showPass ? 'text' : 'password'}
                required
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Ulangi kata sandi"
                className={inputClass}
              />
            </div>
          )}

          <button type="submit" disabled={busy} className={`${btnPrimary} w-full mt-2`}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
            {spreadsheetInfo.needsBootstrap
              ? 'Simpan & Masuk sebagai Super Admin'
              : isRegisterMode
                ? 'Daftar & Masuk'
                : 'Masuk'}
          </button>
        </form>

        {onEnterElectionOnly && (
          <button
            type="button"
            onClick={onEnterElectionOnly}
            className={`${btnSecondary} w-full text-xs`}
          >
            <Vote className="h-3.5 w-3.5 text-[#C81E2B]" />
            Lanjut ke Modul Pemilu Saja
          </button>
        )}

        <div className="flex items-center justify-between pt-3 border-t border-[#E4E7EC] dark:border-[#262B35] text-xs">
          <button
            type="button"
            onClick={onBackToSpreadsheet}
            className="text-[#4B5563] dark:text-[#9CA3AF] hover:text-[#111827] dark:hover:text-white inline-flex items-center gap-1"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {spreadsheetInfo.isAppsScript ? 'Kembali' : 'Ganti Spreadsheet'}
          </button>
          {hasGoogleSession && (
            <button
              type="button"
              onClick={onSignOutGoogle}
              className="text-[#4B5563] dark:text-[#9CA3AF] hover:text-[#B91C1C] dark:hover:text-[#F87171]"
            >
              Keluar Google
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function ElectionAccessGateScreen({
  googleEmail,
  displayName,
  isBootstrapCandidate,
  pendingInvite,
  coordPendingInvite,
  coordCanBootstrap,
  isDeactivated,
  isCoordDeactivated,
  loading,
  busy,
  error,
  onBootstrapAdmin,
  onClaimInvite,
  onActivateCoord,
  onRetry,
  onConnectSheets,
  onSignOutGoogle,
  customLogoUrl,
}: {
  googleEmail: string;
  displayName: string;
  isBootstrapCandidate: boolean;
  pendingInvite: ElectionInviteDoc | null;
  coordPendingInvite?: { role: string; villageName?: string; namaLengkap?: string } | null;
  coordCanBootstrap?: boolean;
  isDeactivated: boolean;
  isCoordDeactivated?: boolean;
  loading: boolean;
  busy: boolean;
  error: string | null;
  onBootstrapAdmin: (namaLengkap: string) => void;
  onClaimInvite: (namaLengkap: string) => void;
  onActivateCoord?: () => void;
  onRetry: () => void;
  onConnectSheets: () => void;
  onSignOutGoogle: () => void;
  customLogoUrl?: string | null;
}) {
  const [nama, setNama] = useState(pendingInvite?.namaLengkap || displayName || '');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (pendingInvite?.namaLengkap && !nama) {
      setNama(pendingInvite.namaLengkap);
    }
  }, [pendingInvite, nama]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(googleEmail);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] dark:bg-[#0D0F12] flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-8 text-center space-y-3">
          <Loader2 className="h-6 w-6 animate-spin text-[#C81E2B] mx-auto" />
          <p className="text-sm font-medium text-[#111827] dark:text-[#F3F4F6]">
            Memeriksa hak akses Modul Pemilu...
          </p>
          <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] truncate">{googleEmail}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8F9FA] dark:bg-[#0D0F12] flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-6 sm:p-8 space-y-5">
        <div className="flex flex-col items-center text-center space-y-2">
          <PsiLogo variant="mark" className="h-12 w-12" customLogoUrl={customLogoUrl} />
          <h1 className="font-display text-xl font-bold text-[#111827] dark:text-[#F3F4F6]">
            {isDeactivated
              ? 'Akun Modul Pemilu Dinonaktifkan'
              : isBootstrapCandidate
                ? 'Aktifkan Super Administrator'
                : pendingInvite
                  ? 'Undangan Akses Ditemukan'
                  : 'Akun Belum Terdaftar'}
          </h1>
          <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] break-all">{googleEmail}</p>
        </div>

        {error && <ErrorBanner message={error} />}

        {isDeactivated && !coordPendingInvite && !coordCanBootstrap ? (
          <p className="text-sm text-[#4B5563] dark:text-[#9CA3AF] leading-relaxed text-center">
            Akses akun Anda pada Modul Pemilu &amp; Badan Saksi saat ini berstatus <strong>Nonaktif</strong>. Hubungi Administrator Partai atau Ketua BAPILU untuk mengaktifkannya kembali.
          </p>
        ) : isCoordDeactivated && !pendingInvite && !isBootstrapCandidate ? (
          <p className="text-sm text-[#4B5563] dark:text-[#9CA3AF] leading-relaxed text-center">
            Akses akun Anda pada Modul Koordinasi &amp; Rapat saat ini berstatus <strong>Nonaktif</strong>. Hubungi Super Administrator DPC Cikupa untuk mengaktifkannya kembali.
          </p>
        ) : coordPendingInvite && onActivateCoord ? (
          <div className="space-y-4">
            <div className="rounded-lg border border-[#C81E2B]/30 bg-[#FEF2F2]/60 dark:bg-[#2F1518]/30 p-3.5 space-y-1.5 text-xs">
              <p className="font-semibold text-[#C81E2B] dark:text-[#F87171]">
                Undangan Modul Koordinasi &amp; Rapat Ditemukan
              </p>
              <div className="flex justify-between gap-2">
                <span className="text-[#6B7280] dark:text-[#9CA3AF]">Peran</span>
                <span className="font-semibold text-[#111827] dark:text-[#F3F4F6] text-right">{coordPendingInvite.role}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#6B7280] dark:text-[#9CA3AF]">Wilayah</span>
                <span className="font-medium text-[#111827] dark:text-[#F3F4F6] text-right">
                  {coordPendingInvite.villageName || 'Seluruh DPC Cikupa'}
                </span>
              </div>
            </div>
            <button type="button" disabled={busy} onClick={onActivateCoord} className={`${btnPrimary} w-full`}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
              Aktifkan Modul Koordinasi &amp; Rapat
            </button>
          </div>
        ) : isBootstrapCandidate ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onBootstrapAdmin(nama.trim() || displayName || 'Super Administrator');
            }}
            className="space-y-4"
          >
            <p className="text-xs text-[#4B5563] dark:text-[#D1D5DB] leading-relaxed rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-[#F8F9FA] dark:bg-[#1C2028] p-3">
              Email ini ditetapkan sebagai <strong>Super Administrator awal</strong> untuk database Pemilu. Setelah aktif, Anda dapat mengelola Master Pemilu serta mengundang 12 peran pengguna lainnya.
            </p>
            <div>
              <label htmlFor="boot-el-name" className={labelClass}>Nama Lengkap *</label>
              <input
                id="boot-el-name"
                type="text"
                required
                minLength={2}
                maxLength={160}
                value={nama}
                onChange={(e) => setNama(e.target.value)}
                placeholder="Nama lengkap Anda"
                className={inputClass}
              />
            </div>
            <button type="submit" disabled={busy} className={`${btnPrimary} w-full`}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
              Aktifkan sebagai Super Administrator
            </button>
          </form>
        ) : pendingInvite ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onClaimInvite(nama.trim() || pendingInvite.namaLengkap);
            }}
            className="space-y-4"
          >
            <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-[#F8F9FA] dark:bg-[#1C2028] p-3.5 space-y-1.5 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-[#6B7280] dark:text-[#9CA3AF]">Peran</span>
                <span className="font-semibold text-[#111827] dark:text-[#F3F4F6] text-right">{pendingInvite.role}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#6B7280] dark:text-[#9CA3AF]">Cakupan</span>
                <span className="font-medium text-[#111827] dark:text-[#F3F4F6] text-right">
                  {formatElectionScopeBadge(pendingInvite.scopeLevel, pendingInvite.scopeName, pendingInvite.scopeCode)}
                </span>
              </div>
            </div>
            <div>
              <label htmlFor="claim-name" className={labelClass}>Konfirmasi Nama Lengkap *</label>
              <input
                id="claim-name"
                type="text"
                required
                minLength={2}
                maxLength={160}
                value={nama}
                onChange={(e) => setNama(e.target.value)}
                className={inputClass}
              />
            </div>
            <button type="submit" disabled={busy} className={`${btnPrimary} w-full`}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
              Aktifkan Akses Pemilu
            </button>
          </form>
        ) : (
          <div className="space-y-3.5 text-center">
            <p className="text-sm text-[#4B5563] dark:text-[#9CA3AF] leading-relaxed">
              Email Google ini belum memiliki undangan pada Modul Pemilu maupun Koordinasi &amp; Rapat. Kirimkan alamat email di bawah kepada Administrator untuk mendapatkan undangan akses.
            </p>
            <div className="flex items-center gap-2 rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-[#F8F9FA] dark:bg-[#1C2028] px-3 py-2">
              <span className="text-xs font-mono text-[#111827] dark:text-[#F3F4F6] truncate flex-1 text-left">
                {googleEmail}
              </span>
              <button
                type="button"
                onClick={handleCopy}
                className="text-xs font-medium text-[#C81E2B] hover:underline inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Tersalin' : 'Salin'}
              </button>
            </div>
            <button type="button" onClick={onRetry} disabled={busy} className={`${btnSecondary} w-full`}>
              <RefreshCw className="h-4 w-4" />
              Periksa Ulang Undangan
            </button>
          </div>
        )}

        <div className="pt-4 border-t border-[#E4E7EC] dark:border-[#262B35] space-y-2.5">
          <button
            type="button"
            onClick={onConnectSheets}
            className={`${btnSecondary} w-full text-xs`}
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Hubungkan Google Sheets Organisasi (SIMO)
          </button>
          <button
            type="button"
            onClick={onSignOutGoogle}
            className="w-full py-1.5 text-xs text-[#6B7280] hover:text-[#B91C1C] dark:hover:text-[#F87171] inline-flex items-center justify-center gap-1 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            Keluar / Ganti Akun Google
          </button>
        </div>
      </div>
    </div>
  );
}

// Re-export btnSecondary so callers have consistent import if needed
export { btnSecondary };
