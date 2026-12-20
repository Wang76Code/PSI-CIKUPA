import { useEffect, useRef, useState } from 'react';
import type { ComponentType, ReactNode } from 'react';
import {
  Activity,
  Award,
  Bell,
  Building2,
  CalendarDays,
  ClipboardCheck,
  Database,
  Download,
  FileBarChart2,
  FileSpreadsheet,
  KeyRound,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  Moon,
  Network,
  RefreshCw,
  ScrollText,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  Upload,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import type { SafeUser, UserPermissions } from '../shared/schema';
import type { ElectionPermissions, ElectionUserDoc } from '../shared/electionSchema';
import { formatElectionScopeBadge } from '../shared/electionSchema';
import type { CoordPermissions, CoordUserDoc } from '../shared/coordinationSchema';
import { apiRequest } from '../lib/api';
import { PsiLogo } from './PsiLogo';
import { PWAInstallButton } from './PWAInstallButton';

export type RouteKey =
  | 'dashboard'
  | 'anggota'
  | 'pengurus-dpc'
  | 'pengurus-dprt'
  | 'jabatan'
  | 'wilayah'
  | 'rapat'
  | 'absensi'
  | 'koord-dashboard'
  | 'koord-struktur'
  | 'koord-rapat'
  | 'koord-tindak-lanjut'
  | 'koord-laporan'
  | 'koord-akses'
  | 'master-pemilu'
  | 'akses-pemilu'
  | 'audit-pemilu'
  | 'laporan'
  | 'import'
  | 'export'
  | 'pengguna'
  | 'log'
  | 'pengaturan';

export type NavGroup = 'Organisasi' | 'Koordinasi & Rapat' | 'BAPILU & Pemilu' | 'Sistem & Laporan';

const NAV_GROUP_ORDER: readonly NavGroup[] = [
  'Organisasi',
  'Koordinasi & Rapat',
  'BAPILU & Pemilu',
  'Sistem & Laporan',
];

interface NavItem {
  key: RouteKey;
  label: string;
  group: NavGroup;
  icon: ComponentType<{ className?: string }>;
  requiresSheets?: boolean;
  requiresElection?: boolean;
  requiresCoord?: boolean;
  visible?: (p: UserPermissions, ep?: ElectionPermissions, cp?: CoordPermissions) => boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { key: 'dashboard', label: 'Dashboard', group: 'Organisasi', icon: LayoutDashboard, requiresSheets: true },
  { key: 'anggota', label: 'Data Anggota', group: 'Organisasi', icon: Users, requiresSheets: true },
  { key: 'pengurus-dpc', label: 'Pengurus DPC', group: 'Organisasi', icon: Building2, requiresSheets: true },
  { key: 'pengurus-dprt', label: 'Pengurus DPRt', group: 'Organisasi', icon: Network, requiresSheets: true },
  { key: 'jabatan', label: 'Master Jabatan', group: 'Organisasi', icon: Award, requiresSheets: true },
  { key: 'wilayah', label: 'Data Wilayah', group: 'Organisasi', icon: MapPin, requiresSheets: true },
  { key: 'rapat', label: 'Rapat (Sheets)', group: 'Organisasi', icon: CalendarDays, requiresSheets: true },
  { key: 'absensi', label: 'Absensi (Sheets)', group: 'Organisasi', icon: ClipboardCheck, requiresSheets: true },

  { key: 'koord-dashboard', label: 'Monitoring Rapat', group: 'Koordinasi & Rapat', icon: LayoutDashboard, requiresCoord: true },
  { key: 'koord-struktur', label: 'Struktur Organisasi', group: 'Koordinasi & Rapat', icon: Network, requiresCoord: true },
  { key: 'koord-rapat', label: 'Manajemen Rapat', group: 'Koordinasi & Rapat', icon: CalendarDays, requiresCoord: true },
  { key: 'koord-tindak-lanjut', label: 'Tindak Lanjut', group: 'Koordinasi & Rapat', icon: ClipboardCheck, requiresCoord: true },
  { key: 'koord-laporan', label: 'Laporan Rapat', group: 'Koordinasi & Rapat', icon: FileBarChart2, requiresCoord: true },
  { key: 'koord-akses', label: 'Akses & Audit Rapat', group: 'Koordinasi & Rapat', icon: ShieldCheck, requiresCoord: true },

  {
    key: 'master-pemilu',
    label: 'Master Pemilu',
    group: 'BAPILU & Pemilu',
    icon: Database,
    requiresElection: true,
    visible: (_p, ep) => Boolean(ep?.canViewMasterPemilu),
  },
  {
    key: 'akses-pemilu',
    label: 'Akses Pemilu',
    group: 'BAPILU & Pemilu',
    icon: ShieldCheck,
    requiresElection: true,
    visible: (_p, ep) => Boolean(ep?.canManageElectionUsers),
  },
  {
    key: 'audit-pemilu',
    label: 'Audit & Skema',
    group: 'BAPILU & Pemilu',
    icon: ScrollText,
    requiresElection: true,
    visible: (_p, ep) => Boolean(ep?.canViewAuditLogs),
  },

  { key: 'laporan', label: 'Laporan', group: 'Sistem & Laporan', icon: FileBarChart2, requiresSheets: true },
  { key: 'import', label: 'Import Data', group: 'Sistem & Laporan', icon: Upload, requiresSheets: true, visible: (p) => p.canImport },
  { key: 'export', label: 'Export Data', group: 'Sistem & Laporan', icon: Download, requiresSheets: true },
  { key: 'pengguna', label: 'Pengguna', group: 'Sistem & Laporan', icon: UserCog, requiresSheets: true, visible: (p) => p.canManageUsers },
  { key: 'log', label: 'Log Aktivitas', group: 'Sistem & Laporan', icon: Activity, requiresSheets: true, visible: (p) => p.canViewLogs },
  { key: 'pengaturan', label: 'Pengaturan', group: 'Sistem & Laporan', icon: Settings, requiresSheets: true },
];

export function isElectionRoute(route: RouteKey): boolean {
  return route === 'master-pemilu' || route === 'akses-pemilu' || route === 'audit-pemilu';
}

export function isCoordRoute(route: RouteKey): boolean {
  return route.startsWith('koord-');
}

interface SearchResults {
  anggota: Array<{ idAnggota: string; namaLengkap: string; desaKelurahan: string; statusKeanggotaan: string }>;
  dpc: Array<{ idAnggota: string; namaLengkap: string; jabatan: string }>;
  dprt: Array<{ idAnggota: string; namaLengkap: string; jabatan: string; desaKelurahan: string }>;
  rapat: Array<{ idRapat: string; judulRapat: string; tanggal: string }>;
  wilayah: Array<{ kodeDesa: string; desaKelurahan: string }>;
}

interface NotificationItem {
  id: string;
  title: string;
  detail: string;
  target: RouteKey;
  level: 'info' | 'warning';
}

export function Layout({
  activeRoute,
  onNavigate,
  user,
  permissions,
  syncedAt,
  syncing,
  onManualSync,
  darkMode,
  onToggleDark,
  onOpenChangePassword,
  onLogout,
  onJumpToMember,
  customLogoUrl,
  sheetsConnected = true,
  electionUser,
  electionPermissions,
  coordUser,
  coordPermissions,
  onConnectSheets,
  children,
}: {
  activeRoute: RouteKey;
  onNavigate: (route: RouteKey) => void;
  user: SafeUser;
  permissions: UserPermissions;
  syncedAt: string;
  syncing: boolean;
  onManualSync: () => void;
  darkMode: boolean;
  onToggleDark: () => void;
  onOpenChangePassword: () => void;
  onLogout: () => void;
  onJumpToMember: (idAnggota: string) => void;
  customLogoUrl?: string | null;
  sheetsConnected?: boolean;
  electionUser?: ElectionUserDoc | null;
  electionPermissions?: ElectionPermissions;
  coordUser?: CoordUserDoc | null;
  coordPermissions?: CoordPermissions;
  onConnectSheets?: () => void;
  children: ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [profileOpen, setProfileOpen] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  const currentNav = NAV_ITEMS.find((n) => n.key === activeRoute);

  useEffect(() => {
    if (!sheetsConnected) {
      setNotifications([]);
      return;
    }
    apiRequest<{ items: NotificationItem[] }>('/notifications', { skipAuthRedirect: true })
      .then((res) => setNotifications(res.items))
      .catch(() => {});
  }, [syncedAt, sheetsConnected]);

  useEffect(() => {
    if (!sheetsConnected || searchTerm.trim().length < 2) {
      setSearchResults(null);
      return;
    }
    const timer = setTimeout(() => {
      apiRequest<SearchResults>('/search', { query: { q: searchTerm.trim() }, skipAuthRedirect: true })
        .then((res) => {
          setSearchResults(res);
          setSearchOpen(true);
        })
        .catch(() => {});
    }, 260);
    return () => clearTimeout(timer);
  }, [searchTerm, sheetsConnected]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (searchRef.current && !searchRef.current.contains(target)) setSearchOpen(false);
      if (notifRef.current && !notifRef.current.contains(target)) setNotifOpen(false);
      if (profileRef.current && !profileRef.current.contains(target)) setProfileOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const visibleItems = NAV_ITEMS.filter((item) => {
    if (item.requiresSheets && !sheetsConnected) return false;
    if (item.requiresElection && !electionPermissions?.isActive) return false;
    if (item.requiresCoord && !coordPermissions?.isActive && !coordUser) return false;
    if (item.visible && !item.visible(permissions, electionPermissions, coordPermissions)) return false;
    return true;
  });

  const groupedNav = NAV_GROUP_ORDER.map((group) => ({
    group,
    items: visibleItems.filter((item) => item.group === group),
  })).filter((g) => g.items.length > 0);

  const hasSearchHits =
    searchResults &&
    (searchResults.anggota.length > 0 ||
      searchResults.dpc.length > 0 ||
      searchResults.dprt.length > 0 ||
      searchResults.rapat.length > 0 ||
      searchResults.wilayah.length > 0);

  const displayName = sheetsConnected ? user.namaLengkap : (electionUser?.namaLengkap || user.namaLengkap);
  const displayHandle = sheetsConnected ? `@${user.username}` : (electionUser?.email || user.username);
  const displayRole = sheetsConnected ? user.role : (electionUser?.role || user.role);
  const homeRoute: RouteKey = sheetsConnected ? 'dashboard' : 'master-pemilu';

  const sidebarContent = (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between gap-2 px-4 h-14 border-b border-[#E4E7EC] dark:border-[#262B35] shrink-0">
        <button
          type="button"
          onClick={() => {
            onNavigate(homeRoute);
            setMobileOpen(false);
          }}
          className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
        >
          <PsiLogo variant="mark" className="h-8 w-8" customLogoUrl={customLogoUrl} />
          <div className="min-w-0 leading-tight">
            <p className="font-display text-sm font-bold text-[#111827] dark:text-[#F3F4F6] truncate">
              SIMO PSI
            </p>
            <p className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF] truncate">
              {sheetsConnected ? 'DPC Kec. Cikupa' : 'BAPILU & Badan Saksi'}
            </p>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 rounded-md text-[#6B7280] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028]"
          aria-label="Tutup menu"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-2.5 py-2.5 space-y-3" aria-label="Navigasi utama">
        {groupedNav.map((section, idx) => (
          <div key={section.group} className="space-y-0.5">
            {groupedNav.length > 1 && (
              <p
                className={`px-3 pb-1 text-[11px] font-medium text-[#6B7280] dark:text-[#9CA3AF] ${
                  idx > 0 ? 'pt-2 border-t border-[#E4E7EC]/70 dark:border-[#262B35]/70' : 'pt-0.5'
                }`}
              >
                {section.group}
              </p>
            )}
            {section.items.map((item) => {
              const Icon = item.icon;
              const active = item.key === activeRoute;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    onNavigate(item.key);
                    setMobileOpen(false);
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-[13.5px] rounded-md transition-colors text-left whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-[#FEF2F2] dark:bg-[#2F1518] text-[#C81E2B] dark:text-[#FCA5A5] font-semibold'
                      : 'text-[#374151] dark:text-[#D1D5DB] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] font-medium'
                  }`}
                >
                  <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#C81E2B] dark:text-[#F87171]' : 'text-[#6B7280] dark:text-[#9CA3AF]'}`} />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="px-4 py-3 border-t border-[#E4E7EC] dark:border-[#262B35] text-[11px] text-[#6B7280] dark:text-[#9CA3AF] shrink-0 space-y-2">
        {sheetsConnected ? (
          <div>
            <p className="truncate font-medium text-[#374151] dark:text-[#D1D5DB]">{user.role}</p>
            <p className="truncate mt-0.5">
              {permissions.isAllRegions ? 'Akses: Seluruh Wilayah' : `Akses: ${permissions.allowedVillage}`}
            </p>
            {electionUser && (
              <p className="truncate mt-1 text-[#C81E2B] dark:text-[#FCA5A5]" title={`Pemilu: ${electionUser.role}`}>
                Pemilu: {electionUser.role}
              </p>
            )}
          </div>
        ) : (
          <>
            <div>
              <p className="truncate font-medium text-[#374151] dark:text-[#D1D5DB]">
                {electionUser?.role || 'Pengguna Pemilu'}
              </p>
              <p className="truncate mt-0.5">
                {electionUser
                  ? formatElectionScopeBadge(electionUser.scopeLevel, electionUser.scopeName, electionUser.scopeCode)
                  : 'Mode Modul Pemilu'}
              </p>
            </div>
            {onConnectSheets && (
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  onConnectSheets();
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#D0D5DD] dark:border-[#343B48] text-xs font-medium text-[#374151] dark:text-[#D1D5DB] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-[#6B7280]" />
                Hubungkan Sheets
              </button>
            )}
          </>
        )}
        <PWAInstallButton variant="sidebar" onAction={() => setMobileOpen(false)} />
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F8F9FA] dark:bg-[#0D0F12] text-[#111827] dark:text-[#F3F4F6]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 lg:fixed lg:inset-y-0 lg:left-0 bg-white dark:bg-[#14171C] border-r border-[#E4E7EC] dark:border-[#262B35] z-30 no-print">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className="fixed inset-0 bg-black/50" onClick={() => setMobileOpen(false)} />
          <aside className="relative w-64 max-w-[82vw] bg-white dark:bg-[#14171C] h-full border-r border-[#E4E7EC] dark:border-[#262B35] z-10">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-60 print:pl-0">
        {/* Clean 3-zone top bar */}
        <header className="sticky top-0 z-20 h-14 bg-white dark:bg-[#14171C] border-b border-[#E4E7EC] dark:border-[#262B35] px-4 sm:px-6 flex items-center justify-between gap-4 no-print">
          {/* Left: Hamburger + Breadcrumb */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 -ml-1.5 rounded-md text-[#4B5563] dark:text-[#D1D5DB] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028]"
              aria-label="Buka menu navigasi"
            >
              <Menu className="h-5 w-5" />
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm min-w-0">
              <span className="hidden sm:inline text-[#6B7280] dark:text-[#9CA3AF] whitespace-nowrap">
                {currentNav?.group === 'BAPILU & Pemilu'
                  ? 'BAPILU & Pemilu'
                  : currentNav?.group === 'Koordinasi & Rapat'
                    ? 'Koordinasi & Rapat'
                    : 'SIMO PSI'}
              </span>
              <span className="hidden sm:inline text-[#D0D5DD] dark:text-[#343B48]">/</span>
              <span className="font-semibold text-[#111827] dark:text-[#F3F4F6] truncate">
                {currentNav?.label ?? (sheetsConnected ? 'Dashboard' : 'Master Pemilu')}
              </span>
            </nav>
          </div>

          {/* Center: Global Search (Sheets only) */}
          {sheetsConnected ? (
            <div ref={searchRef} className="relative flex-1 max-w-md hidden md:block">
              <Search className="h-4 w-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchTerm}
                onFocus={() => searchResults && setSearchOpen(true)}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Cari nama, ID, NIK, HP, desa, rapat..."
                aria-label="Pencarian global"
                className="w-full pl-9 pr-3 py-1.5 text-sm rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-[#F8F9FA] dark:bg-[#1C2028] text-[#111827] dark:text-[#F3F4F6] placeholder:text-[#9CA3AF] focus:bg-white dark:focus:bg-[#14171C] focus:border-[#C81E2B] focus:outline-none"
              />
              {searchOpen && searchResults && (
                <div className="absolute left-0 right-0 top-full mt-1.5 rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] shadow-lg max-h-96 overflow-y-auto z-40 divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                  {!hasSearchHits ? (
                    <p className="p-4 text-xs text-[#6B7280] text-center">Tidak ditemukan hasil untuk "{searchTerm}".</p>
                  ) : (
                    <>
                      {searchResults.anggota.length > 0 && (
                        <div className="p-2">
                          <p className="px-2 py-1 text-[11px] font-semibold text-[#6B7280]">Anggota</p>
                          {searchResults.anggota.map((a) => (
                            <button
                              key={a.idAnggota}
                              type="button"
                              onClick={() => {
                                setSearchOpen(false);
                                setSearchTerm('');
                                onJumpToMember(a.idAnggota);
                              }}
                              className="w-full text-left px-2 py-1.5 rounded-md hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] flex items-center justify-between gap-2 text-xs"
                            >
                              <span className="truncate font-medium">{a.namaLengkap}</span>
                              <span className="text-[#6B7280] font-mono shrink-0">{a.idAnggota} · {a.desaKelurahan}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.dpc.length > 0 && (
                        <div className="p-2">
                          <p className="px-2 py-1 text-[11px] font-semibold text-[#6B7280]">Pengurus DPC</p>
                          {searchResults.dpc.map((p) => (
                            <button
                              key={p.idAnggota}
                              type="button"
                              onClick={() => { setSearchOpen(false); onNavigate('pengurus-dpc'); }}
                              className="w-full text-left px-2 py-1.5 rounded-md hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] flex items-center justify-between gap-2 text-xs"
                            >
                              <span className="truncate font-medium">{p.namaLengkap}</span>
                              <span className="text-[#6B7280] shrink-0">{p.jabatan}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.dprt.length > 0 && (
                        <div className="p-2">
                          <p className="px-2 py-1 text-[11px] font-semibold text-[#6B7280]">Pengurus DPRt</p>
                          {searchResults.dprt.map((p) => (
                            <button
                              key={`${p.idAnggota}-${p.desaKelurahan}`}
                              type="button"
                              onClick={() => { setSearchOpen(false); onNavigate('pengurus-dprt'); }}
                              className="w-full text-left px-2 py-1.5 rounded-md hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] flex items-center justify-between gap-2 text-xs"
                            >
                              <span className="truncate font-medium">{p.namaLengkap}</span>
                              <span className="text-[#6B7280] shrink-0">{p.jabatan} · {p.desaKelurahan}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.rapat.length > 0 && (
                        <div className="p-2">
                          <p className="px-2 py-1 text-[11px] font-semibold text-[#6B7280]">Rapat</p>
                          {searchResults.rapat.map((r) => (
                            <button
                              key={r.idRapat}
                              type="button"
                              onClick={() => { setSearchOpen(false); onNavigate('rapat'); }}
                              className="w-full text-left px-2 py-1.5 rounded-md hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] flex items-center justify-between gap-2 text-xs"
                            >
                              <span className="truncate font-medium">{r.judulRapat}</span>
                              <span className="text-[#6B7280] font-mono shrink-0">{r.tanggal}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.wilayah.length > 0 && (
                        <div className="p-2">
                          <p className="px-2 py-1 text-[11px] font-semibold text-[#6B7280]">Wilayah</p>
                          {searchResults.wilayah.map((w) => (
                            <button
                              key={w.kodeDesa}
                              type="button"
                              onClick={() => { setSearchOpen(false); onNavigate('wilayah'); }}
                              className="w-full text-left px-2 py-1.5 rounded-md hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] flex items-center justify-between gap-2 text-xs"
                            >
                              <span className="truncate font-medium">{w.desaKelurahan}</span>
                              <span className="text-[#6B7280] font-mono shrink-0">{w.kodeDesa}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="flex-1" />
          )}

          {/* Right: Install + Sync/Refresh + Theme + Notifications + User */}
          <div className="flex items-center gap-1.5 shrink-0">
            <PWAInstallButton variant="header" />
            <button
              type="button"
              onClick={onManualSync}
              disabled={syncing}
              title={
                sheetsConnected
                  ? syncedAt
                    ? `Sinkron terakhir: ${syncedAt}`
                    : 'Sinkronkan Google Sheets'
                  : 'Muat ulang data Pemilu'
              }
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[#374151] dark:text-[#D1D5DB] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin text-[#C81E2B]' : ''}`} />
              <span className="hidden xl:inline tabular-nums">
                {sheetsConnected
                  ? syncing
                    ? 'Menyinkronkan...'
                    : syncedAt
                      ? syncedAt.slice(11, 16)
                      : 'Sinkron'
                  : syncing
                    ? 'Memuat...'
                    : 'Muat Ulang'}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleDark}
              className="p-2 rounded-lg text-[#4B5563] dark:text-[#D1D5DB] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] cursor-pointer"
              aria-label={darkMode ? 'Aktifkan mode terang' : 'Aktifkan mode gelap'}
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {/* Real Notifications (Sheets only) */}
            {sheetsConnected && (
              <div ref={notifRef} className="relative">
                <button
                  type="button"
                  onClick={() => setNotifOpen((v) => !v)}
                  className="relative p-2 rounded-lg text-[#4B5563] dark:text-[#D1D5DB] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] cursor-pointer"
                  aria-label="Notifikasi"
                >
                  <Bell className="h-4 w-4" />
                  {notifications.length > 0 && (
                    <span className="absolute top-1 right-1 text-[9px] font-mono font-semibold text-[#C81E2B] dark:text-[#F87171] leading-none">
                      {notifications.length}
                    </span>
                  )}
                </button>
                {notifOpen && (
                  <div className="absolute right-0 top-full mt-1.5 w-80 max-w-[90vw] rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] shadow-lg z-40">
                    <div className="px-4 py-2.5 border-b border-[#E4E7EC] dark:border-[#262B35] flex items-center justify-between">
                      <span className="text-xs font-semibold">Notifikasi</span>
                      <span className="text-[11px] text-[#6B7280] tabular-nums">{notifications.length} item</span>
                    </div>
                    <div className="max-h-72 overflow-y-auto divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                      {notifications.length === 0 ? (
                        <p className="p-4 text-xs text-[#6B7280] text-center">Tidak ada pemberitahuan aktif.</p>
                      ) : (
                        notifications.map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => {
                              setNotifOpen(false);
                              onNavigate(n.target);
                            }}
                            className="w-full text-left px-4 py-2.5 hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028]"
                          >
                            <p className={`text-xs font-medium ${n.level === 'warning' ? 'text-[#B45309] dark:text-[#FBBF24]' : 'text-[#111827] dark:text-[#F3F4F6]'}`}>
                              {n.title}
                            </p>
                            <p className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF] mt-0.5 leading-snug">
                              {n.detail}
                            </p>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* User profile menu */}
            <div ref={profileRef} className="relative">
              <button
                type="button"
                onClick={() => setProfileOpen((v) => !v)}
                className="flex items-center gap-2 pl-2 pr-2.5 py-1.5 rounded-lg hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] text-left cursor-pointer"
              >
                <span className="h-7 w-7 rounded-md bg-[#C81E2B] text-white text-xs font-semibold flex items-center justify-center shrink-0">
                  {displayName.slice(0, 2).toUpperCase()}
                </span>
                <span className="hidden sm:block text-xs font-medium max-w-[120px] truncate">
                  {displayName}
                </span>
              </button>
              {profileOpen && (
                <div className="absolute right-0 top-full mt-1.5 w-64 rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] shadow-lg z-40 py-1.5 text-sm">
                  <div className="px-3.5 py-2 border-b border-[#E4E7EC] dark:border-[#262B35]">
                    <p className="font-semibold text-xs truncate">{displayName}</p>
                    <p className="text-[11px] text-[#6B7280] font-mono truncate">{displayHandle}</p>
                    <p className="text-[11px] text-[#4B5563] dark:text-[#9CA3AF] truncate mt-0.5">{displayRole}</p>
                  </div>
                  {sheetsConnected ? (
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        onOpenChangePassword();
                      }}
                      className="w-full text-left px-3.5 py-2 text-xs hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] flex items-center gap-2 cursor-pointer"
                    >
                      <KeyRound className="h-3.5 w-3.5 text-[#6B7280]" />
                      Ganti Kata Sandi
                    </button>
                  ) : (
                    onConnectSheets && (
                      <button
                        type="button"
                        onClick={() => {
                          setProfileOpen(false);
                          onConnectSheets();
                        }}
                        className="w-full text-left px-3.5 py-2 text-xs hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] flex items-center gap-2 cursor-pointer"
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5 text-[#6B7280]" />
                        Hubungkan Google Sheets
                      </button>
                    )
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onLogout();
                    }}
                    className="w-full text-left px-3.5 py-2 text-xs text-[#B91C1C] dark:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#2F1518] flex items-center gap-2 cursor-pointer"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    {sheetsConnected ? 'Keluar Aplikasi' : 'Keluar Akun Google'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto print:p-0 print:max-w-none">
          {children}
        </main>
      </div>
    </div>
  );
}
