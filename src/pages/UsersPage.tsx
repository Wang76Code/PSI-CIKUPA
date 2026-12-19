import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Check,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  Shield,
  Trash2,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { OFFICIAL_VILLAGES, ROLES, getPermissions, normalizeVillageName } from '../shared/schema';
import type { SafeUser, UserRole } from '../shared/schema';
import { apiRequest } from '../lib/api';
import type { PageSharedProps } from '../lib/types';
import {
  EmptyState,
  ErrorBanner,
  Modal,
  StatusText,
  TableSkeleton,
  btnPrimary,
  btnSecondary,
  inputClass,
  labelClass,
} from '../components/UiPrimitives';

const ROLE_META: Record<
  UserRole,
  {
    shortLabel: string;
    colorClass: string;
    description: string;
    scopeRule: string;
  }
> = {
  'SUPER ADMIN': {
    shortLabel: 'Super Admin',
    colorClass: 'text-[#C81E2B] dark:text-[#F87171]',
    description: 'Kendali penuh sistem, akun pengguna, pengaturan, backup/restore, audit, dan hapus permanen.',
    scopeRule: 'Seluruh 14 desa/kelurahan',
  },
  'ADMIN DPC': {
    shortLabel: 'Admin DPC',
    colorClass: 'text-[#1D4ED8] dark:text-[#60A5FA]',
    description: 'Kelola penuh anggota, pengurus DPC/DPRt, jabatan, wilayah, rapat, absensi, impor/ekspor, dan audit.',
    scopeRule: 'Seluruh 14 desa/kelurahan',
  },
  'ADMIN DPRt': {
    shortLabel: 'Admin DPRt',
    colorClass: 'text-[#0F766E] dark:text-[#2DD4BF]',
    description: 'Kelola anggota, pengurus DPRt, rapat, absensi, impor, dan log khusus pada satu desa/kelurahan.',
    scopeRule: 'Wajib 1 desa/kelurahan',
  },
  OPERATOR: {
    shortLabel: 'Operator',
    colorClass: 'text-[#B45309] dark:text-[#FBBF24]',
    description: 'Tambah/ubah data anggota dan kelola absensi sesuai wilayah akses. NIK tampil tersamar.',
    scopeRule: '1 desa/kelurahan atau semua',
  },
  VIEWER: {
    shortLabel: 'Viewer',
    colorClass: 'text-[#475569] dark:text-[#94A3B8]',
    description: 'Akses baca dan ekspor laporan saja tanpa izin mengubah data. NIK tampil tersamar.',
    scopeRule: '1 desa/kelurahan atau semua',
  },
};

const VALID_VILLAGES = new Set(OFFICIAL_VILLAGES.map((v) => v.nama));

function resolveDefaultVillage(role: UserRole, current: string): string {
  if (role === 'SUPER ADMIN' || role === 'ADMIN DPC') return 'SEMUA';
  const normalized = normalizeVillageName(current);
  if (role === 'ADMIN DPRt') {
    if (!normalized || normalized === 'SEMUA' || !VALID_VILLAGES.has(normalized)) {
      return OFFICIAL_VILLAGES[0]?.nama ?? 'BITUNG JAYA';
    }
    return normalized;
  }
  if (!normalized || normalized === 'SEMUA') return 'SEMUA';
  return VALID_VILLAGES.has(normalized) ? normalized : 'SEMUA';
}

function generateSecurePassword(length = 12): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%*';
  const all = upper + lower + digits + symbols;
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);

  const chars: string[] = [
    upper[bytes[0] % upper.length],
    lower[bytes[1] % lower.length],
    digits[bytes[2] % digits.length],
    symbols[bytes[3] % symbols.length],
  ];
  for (let i = 4; i < length; i++) {
    chars.push(all[bytes[i] % all.length]);
  }
  // Fisher-Yates shuffle using CSPRNG
  const shuffleBytes = new Uint32Array(chars.length);
  crypto.getRandomValues(shuffleBytes);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = shuffleBytes[i] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function formatScopeLabel(role: UserRole, wilayahAkses: string): { tier: string; scope: string } {
  const normalized = normalizeVillageName(wilayahAkses);
  const isAll =
    role === 'SUPER ADMIN' ||
    role === 'ADMIN DPC' ||
    !normalized ||
    normalized === 'SEMUA' ||
    normalized === 'ALL' ||
    normalized === 'KECAMATAN CIKUPA';
  const tier = role === 'ADMIN DPRt' ? 'DPRt' : 'DPC';
  if (isAll) {
    return { tier, scope: 'Seluruh Kecamatan (14 Desa/Kel.)' };
  }
  const found = OFFICIAL_VILLAGES.find((v) => v.nama === normalized);
  return {
    tier,
    scope: found ? `${found.nama} (${found.kode})` : normalized,
  };
}

interface DriveShareResult {
  status:
    | 'shared'
    | 'updated'
    | 'already_shared'
    | 'revoked'
    | 'skipped_owner'
    | 'skipped_empty'
    | 'needs_scope'
    | 'forbidden'
    | 'error';
  role?: 'writer' | 'reader';
  email?: string;
  message: string;
}

export function UsersPage({ user, permissions, refreshKey, notify, confirm, onDataChanged, onReauthDrive }: PageSharedProps) {
  const [items, setItems] = useState<SafeUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [driveScopeNeeded, setDriveScopeNeeded] = useState(false);
  const [syncingShares, setSyncingShares] = useState(false);
  const [sharingUserId, setSharingUserId] = useState<string | null>(null);
  const [reauthingDrive, setReauthingDrive] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'SEMUA' | UserRole>('SEMUA');
  const [statusFilter, setStatusFilter] = useState<'SEMUA' | 'Aktif' | 'Nonaktif'>('SEMUA');
  const [wilayahFilter, setWilayahFilter] = useState('SEMUA_FILTER');

  // Role guide modal
  const [guideOpen, setGuideOpen] = useState(false);

  // Create/edit modal
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<SafeUser | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [showCreatePassword, setShowCreatePassword] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'create' | 'reset' | null>(null);
  const [form, setForm] = useState({
    namaLengkap: '',
    username: '',
    password: '',
    role: 'OPERATOR' as UserRole,
    wilayahAkses: 'SEMUA',
    statusAkun: 'Aktif' as 'Aktif' | 'Nonaktif',
    email: '',
  });

  // Reset password modal
  const [resetTarget, setResetTarget] = useState<SafeUser | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    apiRequest<{ items: SafeUser[] }>('/users')
      .then((res) => setItems(res.items))
      .catch((err) => setError(err instanceof Error ? err.message : 'Gagal memuat pengguna.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (permissions.canManageUsers) load();
  }, [load, refreshKey, permissions.canManageUsers]);

  const roleSummary = useMemo(() => {
    const counts = {} as Record<UserRole, { total: number; aktif: number }>;
    for (const r of ROLES) counts[r] = { total: 0, aktif: 0 };
    for (const u of items) {
      if (counts[u.role]) {
        counts[u.role].total += 1;
        if (u.statusAkun === 'Aktif') counts[u.role].aktif += 1;
      }
    }
    return counts;
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((u) => {
      if (roleFilter !== 'SEMUA' && u.role !== roleFilter) return false;
      if (statusFilter !== 'SEMUA' && u.statusAkun !== statusFilter) return false;
      if (wilayahFilter === 'ALL_REGION') {
        const norm = normalizeVillageName(u.wilayahAkses);
        const isAll =
          u.role === 'SUPER ADMIN' ||
          u.role === 'ADMIN DPC' ||
          !norm ||
          norm === 'SEMUA' ||
          norm === 'ALL' ||
          norm === 'KECAMATAN CIKUPA';
        if (!isAll) return false;
      } else if (wilayahFilter !== 'SEMUA_FILTER') {
        if (normalizeVillageName(u.wilayahAkses) !== wilayahFilter) return false;
      }
      if (!q) return true;
      return (
        u.namaLengkap.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q) ||
        (u.wilayahAkses || '').toLowerCase().includes(q)
      );
    });
  }, [items, search, roleFilter, statusFilter, wilayahFilter]);

  const hasActiveFilter =
    Boolean(search.trim()) ||
    roleFilter !== 'SEMUA' ||
    statusFilter !== 'SEMUA' ||
    wilayahFilter !== 'SEMUA_FILTER';

  const resetFilters = () => {
    setSearch('');
    setRoleFilter('SEMUA');
    setStatusFilter('SEMUA');
    setWilayahFilter('SEMUA_FILTER');
  };

  if (!permissions.canManageUsers) {
    return <ErrorBanner message="Hanya Super Admin yang dapat mengelola akun pengguna." />;
  }

  const editingIsSelf = Boolean(editing && editing.username.toLowerCase() === user.username.toLowerCase());
  const needsVillage = form.role === 'ADMIN DPRt' || form.role === 'OPERATOR' || form.role === 'VIEWER';

  const openCreate = () => {
    setEditing(null);
    setFormError(null);
    setShowCreatePassword(false);
    setCopiedKey(null);
    setForm({
      namaLengkap: '',
      username: '',
      password: '',
      role: 'OPERATOR',
      wilayahAkses: OFFICIAL_VILLAGES.find((v) => v.nama === 'CIKUPA')?.nama ?? OFFICIAL_VILLAGES[0].nama,
      statusAkun: 'Aktif',
      email: '',
    });
    setOpen(true);
  };

  const openEdit = (u: SafeUser) => {
    setEditing(u);
    setFormError(null);
    setShowCreatePassword(false);
    setCopiedKey(null);
    setForm({
      namaLengkap: u.namaLengkap,
      username: u.username,
      password: '',
      role: u.role,
      wilayahAkses: resolveDefaultVillage(u.role, u.wilayahAkses),
      statusAkun: u.statusAkun === 'Nonaktif' ? 'Nonaktif' : 'Aktif',
      email: u.email || '',
    });
    setOpen(true);
  };

  const handleRoleChange = (nextRole: UserRole) => {
    setForm((prev) => ({
      ...prev,
      role: nextRole,
      wilayahAkses: resolveDefaultVillage(nextRole, prev.wilayahAkses),
    }));
    setFormError(null);
  };

  const copyPassword = async (value: string, key: 'create' | 'reset') => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      notify('info', 'Kata sandi disalin ke papan klip.');
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      notify('error', 'Gagal menyalin kata sandi. Silakan salin secara manual.');
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const nama = form.namaLengkap.trim();
    const uname = form.username.trim();
    if (nama.length < 2) {
      setFormError('Nama lengkap minimal 2 karakter.');
      return;
    }
    if (!editing) {
      if (uname.length < 3 || !/^[a-zA-Z0-9._-]+$/.test(uname)) {
        setFormError('Username minimal 3 karakter dan hanya boleh huruf, angka, titik, underscore, atau strip.');
        return;
      }
      if (form.password.length < 8) {
        setFormError('Kata sandi awal minimal 8 karakter.');
        return;
      }
    }

    const finalWilayah = resolveDefaultVillage(form.role, form.wilayahAkses);
    if (form.role === 'ADMIN DPRt' && !VALID_VILLAGES.has(finalWilayah)) {
      setFormError('Admin DPRt wajib memilih satu desa/kelurahan resmi Kecamatan Cikupa.');
      return;
    }

    const approvedEmail = form.email.trim().toLowerCase();
    if (approvedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(approvedEmail)) {
      setFormError('Format Email Disetujui tidak valid.');
      return;
    }

    const scopeText =
      finalWilayah === 'SEMUA' ? 'Seluruh Kecamatan (14 Desa/Kel.)' : finalWilayah;
    const emailNote = approvedEmail ? `\nEmail disetujui: ${approvedEmail}` : '\nEmail disetujui: tidak dibatasi';

    const reportDriveShare = (res: DriveShareResult | undefined, fallbackPrefix: string) => {
      if (!res) {
        notify('success', fallbackPrefix);
        return;
      }
      if (res.status === 'needs_scope') {
        setDriveScopeNeeded(true);
        notify('info', `${fallbackPrefix} Izin bagikan otomatis Google Drive belum aktif — klik "Aktifkan Izin Drive".`);
        return;
      }
      if (res.status === 'forbidden' || res.status === 'error') {
        notify('error', `${fallbackPrefix} ${res.message}`);
        return;
      }
      if (res.status === 'skipped_empty') {
        notify('success', fallbackPrefix);
        return;
      }
      setDriveScopeNeeded(false);
      notify('success', `${fallbackPrefix} ${res.message}`);
    };

    confirm({
      title: editing ? 'Simpan Perubahan Pengguna?' : 'Buat Akun Pengguna Baru?',
      description: `${editing ? 'Perbarui' : 'Tambahkan'} akun @${uname} dengan peran ${form.role} (${scopeText}).${emailNote}${approvedEmail ? ` (otomatis dibagikan sebagai ${form.role === 'VIEWER' ? 'Viewer' : 'Editor'})` : ''}${editing && form.statusAkun === 'Nonaktif' ? '\n\nSesi login aktif dan akses Google Drive pengguna ini akan otomatis dicabut.' : ''}${!editing ? '\n\nKata sandi disimpan dalam bentuk hash aman.' : ''}`,
      onConfirm: async () => {
        try {
          if (editing) {
            const res = await apiRequest<{ ok: boolean; driveShare?: DriveShareResult; revokedDriveShare?: DriveShareResult }>(
              `/users/${encodeURIComponent(editing.idUser)}`,
              {
                method: 'PUT',
                body: {
                  namaLengkap: nama,
                  role: form.role,
                  wilayahAkses: finalWilayah,
                  statusAkun: form.statusAkun,
                  email: approvedEmail,
                },
              },
            );
            const prefix = `Pengguna @${editing.username} diperbarui.`;
            const revokeWarning =
              res.revokedDriveShare &&
              ['needs_scope', 'forbidden', 'error'].includes(res.revokedDriveShare.status)
                ? res.revokedDriveShare
                : undefined;
            if (res.driveShare && revokeWarning) {
              const needsScope =
                res.driveShare.status === 'needs_scope' || revokeWarning.status === 'needs_scope';
              if (needsScope) setDriveScopeNeeded(true);
              const revokeMsg =
                revokeWarning.status === 'needs_scope'
                  ? 'Izin cabut akses email lama belum aktif — klik "Aktifkan Izin Drive".'
                  : revokeWarning.message;
              const grantMsg =
                res.driveShare.status === 'needs_scope'
                  ? 'Izin bagikan otomatis belum aktif.'
                  : res.driveShare.status === 'skipped_empty'
                    ? ''
                    : res.driveShare.message;
              const level =
                res.driveShare.status === 'forbidden' ||
                res.driveShare.status === 'error' ||
                revokeWarning.status === 'forbidden' ||
                revokeWarning.status === 'error'
                  ? 'error'
                  : 'info';
              notify(level, [prefix, grantMsg, revokeMsg].filter(Boolean).join(' '));
            } else {
              reportDriveShare(res.driveShare ?? res.revokedDriveShare, prefix);
            }
          } else {
            const res = await apiRequest<{ item: SafeUser; driveShare?: DriveShareResult }>('/users', {
              method: 'POST',
              body: {
                namaLengkap: nama,
                username: uname,
                password: form.password,
                role: form.role,
                wilayahAkses: finalWilayah,
                statusAkun: form.statusAkun,
                email: approvedEmail,
              },
            });
            reportDriveShare(res.driveShare, `Akun @${uname} dibuat.`);
          }
          setOpen(false);
          onDataChanged();
          load();
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal menyimpan pengguna.');
        }
      },
    });
  };

  const handleShareSingle = async (u: SafeUser) => {
    if (!u.email) return;
    setSharingUserId(u.idUser);
    try {
      const res = await apiRequest<{ ok: boolean; driveShare: DriveShareResult }>(
        `/users/${encodeURIComponent(u.idUser)}/share-drive`,
        { method: 'POST' },
      );
      if (res.driveShare.status === 'needs_scope') {
        setDriveScopeNeeded(true);
        notify('info', res.driveShare.message);
      } else if (res.driveShare.status === 'forbidden' || res.driveShare.status === 'error') {
        notify('error', res.driveShare.message);
      } else {
        setDriveScopeNeeded(false);
        notify('success', res.driveShare.message);
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal membagikan file Google Drive.');
    } finally {
      setSharingUserId(null);
    }
  };

  const handleSyncAllShares = async () => {
    setSyncingShares(true);
    try {
      const res = await apiRequest<{
        total: number;
        shared: number;
        updated: number;
        alreadyShared: number;
        skippedOwner: number;
        failed: number;
        needsScope: boolean;
      }>('/users/sync-drive-shares', { method: 'POST' });
      if (res.needsScope) {
        setDriveScopeNeeded(true);
        notify('info', 'Izin otomatis bagikan Google Drive belum aktif. Klik "Aktifkan Izin Drive" di atas tabel.');
      } else if (res.total === 0) {
        notify('info', 'Belum ada akun aktif yang memiliki Email Disetujui.');
      } else {
        setDriveScopeNeeded(false);
        notify(
          res.failed > 0 ? 'info' : 'success',
          `Sinkronisasi selesai: ${res.shared} dibagikan baru, ${res.updated} peran diperbarui, ${res.alreadyShared + res.skippedOwner} sudah sesuai${res.failed > 0 ? `, ${res.failed} gagal` : ''}.`,
        );
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal menyinkronkan izin Google Drive.');
    } finally {
      setSyncingShares(false);
    }
  };

  const handleActivateDriveScope = async () => {
    if (!onReauthDrive) return;
    setReauthingDrive(true);
    try {
      const ok = await onReauthDrive();
      if (ok) {
        setDriveScopeNeeded(false);
        notify('success', 'Izin Google Drive aktif! Sekarang Anda dapat menyinkronkan share otomatis.');
      }
    } finally {
      setReauthingDrive(false);
    }
  };

  const handleToggleStatus = (u: SafeUser) => {
    const nextStatus = u.statusAkun === 'Aktif' ? 'Nonaktif' : 'Aktif';
    confirm({
      title: nextStatus === 'Nonaktif' ? 'Nonaktifkan Akun Pengguna?' : 'Aktifkan Kembali Akun?',
      description:
        nextStatus === 'Nonaktif'
          ? `Nonaktifkan akun @${u.username} (${u.namaLengkap}). Pengguna tidak akan bisa masuk dan sesi aktifnya langsung dikeluarkan.`
          : `Aktifkan kembali akun @${u.username} (${u.namaLengkap}) dengan peran ${u.role}.`,
      confirmLabel: nextStatus === 'Nonaktif' ? 'Nonaktifkan' : 'Aktifkan',
      destructive: nextStatus === 'Nonaktif',
      onConfirm: async () => {
        try {
          const res = await apiRequest<{ ok: boolean; driveShare?: DriveShareResult }>(
            `/users/${encodeURIComponent(u.idUser)}`,
            {
              method: 'PUT',
              body: {
                namaLengkap: u.namaLengkap,
                role: u.role,
                wilayahAkses: resolveDefaultVillage(u.role, u.wilayahAkses),
                statusAkun: nextStatus,
              },
            },
          );
          if (res.driveShare?.status === 'needs_scope') {
            setDriveScopeNeeded(true);
            notify('info', `Akun @${u.username} sekarang ${nextStatus}. Izin bagikan Drive otomatis belum aktif.`);
          } else if (res.driveShare && res.driveShare.status !== 'skipped_empty') {
            notify(
              res.driveShare.status === 'error' || res.driveShare.status === 'forbidden' ? 'info' : 'success',
              `Akun @${u.username} sekarang ${nextStatus}. ${res.driveShare.message}`,
            );
          } else {
            notify('success', `Akun @${u.username} sekarang ${nextStatus}.`);
          }
          onDataChanged();
          load();
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal memperbarui status akun.');
        }
      },
    });
  };

  const handleReset = (e: FormEvent) => {
    e.preventDefault();
    setResetError(null);
    if (!resetTarget) return;
    if (newPassword.length < 8) {
      setResetError('Kata sandi baru minimal 8 karakter.');
      return;
    }
    confirm({
      title: 'Reset Kata Sandi Pengguna?',
      description: `Reset kata sandi akun @${resetTarget.username}. Sesi login aktif pengguna tersebut akan otomatis dikeluarkan.`,
      confirmLabel: 'Reset Kata Sandi',
      onConfirm: async () => {
        try {
          await apiRequest(`/users/${encodeURIComponent(resetTarget.idUser)}/reset-password`, {
            method: 'POST',
            body: { newPassword },
          });
          notify('success', `Kata sandi @${resetTarget.username} berhasil direset.`);
          setResetTarget(null);
          setNewPassword('');
          setShowResetPassword(false);
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal mereset kata sandi.');
        }
      },
    });
  };

  const handleDelete = (u: SafeUser) => {
    confirm({
      title: 'Hapus Akun Pengguna?',
      description: `Hapus akun @${u.username} (${u.namaLengkap}) secara permanen dari sheet USERS. Sesi login aktifnya akan dikeluarkan.`,
      confirmLabel: 'Hapus Akun',
      destructive: true,
      onConfirm: async () => {
        try {
          const res = await apiRequest<{ ok: boolean; driveShare?: DriveShareResult }>(
            `/users/${encodeURIComponent(u.idUser)}`,
            { method: 'DELETE' },
          );
          if (res.driveShare?.status === 'needs_scope') {
            setDriveScopeNeeded(true);
            notify('info', `Akun @${u.username} dihapus. Cabut izin Drive manual atau aktifkan izin Drive otomatis.`);
          } else if (res.driveShare && res.driveShare.status === 'revoked') {
            notify('success', `Akun @${u.username} dihapus. ${res.driveShare.message}`);
          } else {
            notify('success', `Akun @${u.username} dihapus.`);
          }
          onDataChanged();
          load();
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal menghapus akun.');
        }
      },
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Manajemen Pengguna</h1>
          <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">
            Kelola akun 5 peran (Super Admin, Admin DPC, Admin DPRt, Operator, Viewer) dan batas wilayah akses
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleSyncAllShares()}
            disabled={syncingShares || loading || items.filter((u) => u.statusAkun === 'Aktif' && Boolean(u.email)).length === 0}
            className={btnSecondary}
            title="Bagikan otomatis spreadsheet Google Drive ke semua akun aktif yang memiliki Email Disetujui"
          >
            <Share2 className={`h-4 w-4 ${syncingShares ? 'animate-pulse text-[#C81E2B]' : ''}`} />
            {syncingShares ? 'Menyinkronkan...' : 'Sinkronkan Share Drive'}
          </button>
          <button type="button" onClick={() => setGuideOpen(true)} className={btnSecondary}>
            <Shield className="h-4 w-4" /> Matriks Peran
          </button>
          <button type="button" onClick={openCreate} className={btnPrimary}>
            <Plus className="h-4 w-4" /> Tambah Pengguna
          </button>
        </div>
      </div>

      {driveScopeNeeded && (
        <div className="rounded-lg border border-[#FCD34D] dark:border-[#92400E] bg-[#FFFBEB] dark:bg-[#2A1E0A] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-[#92400E] dark:text-[#FDE68A]">
          <p className="leading-snug flex-1 min-w-[220px]">
            <strong>Izin bagikan otomatis Google Drive belum aktif.</strong> Setujui ulang izin Google Drive (centang kotak akses Google Drive) agar setiap penambahan, edit peran, atau penonaktifan pengguna otomatis mengatur hak akses file spreadsheet.
          </p>
          {onReauthDrive && (
            <button
              type="button"
              disabled={reauthingDrive}
              onClick={() => void handleActivateDriveScope()}
              className="px-3 py-1.5 rounded-md bg-[#C81E2B] hover:bg-[#A51622] text-white font-medium whitespace-nowrap disabled:opacity-50 cursor-pointer"
            >
              {reauthingDrive ? 'Membuka Google...' : 'Aktifkan Izin Drive'}
            </button>
          )}
        </div>
      )}

      {/* 5-Role Summary Strip (clickable filter) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {ROLES.map((role) => {
          const meta = ROLE_META[role];
          const stats = roleSummary[role];
          const active = roleFilter === role;
          return (
            <button
              key={role}
              type="button"
              onClick={() => setRoleFilter((prev) => (prev === role ? 'SEMUA' : role))}
              className={`text-left p-3.5 rounded-lg border transition-colors cursor-pointer bg-white dark:bg-[#14171C] ${
                active
                  ? 'border-[#C81E2B] ring-1 ring-[#C81E2B]/30'
                  : 'border-[#E4E7EC] dark:border-[#262B35] hover:border-[#C81E2B]/50'
              }`}
            >
              <p className={`text-xs font-semibold tracking-wide truncate ${meta.colorClass}`}>
                {meta.shortLabel}
              </p>
              <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-[#111827] dark:text-[#F3F4F6]">
                {loading ? '—' : stats.total}
              </p>
              <p className="mt-0.5 text-[11px] text-[#6B7280] dark:text-[#9CA3AF] truncate">
                {loading ? 'Memuat...' : `${stats.aktif} aktif · ${meta.scopeRule.toLowerCase()}`}
              </p>
            </button>
          );
        })}
      </div>

      {/* Search & Filters */}
      <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-center">
          <div className="relative lg:col-span-5">
            <Search className="h-4 w-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama, username, email, peran, atau desa..."
              className={`${inputClass} pl-9 pr-8`}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#111827] dark:hover:text-white"
                aria-label="Hapus pencarian"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="lg:col-span-2">
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as 'SEMUA' | UserRole)}
              aria-label="Filter peran"
              className={inputClass}
            >
              <option value="SEMUA">Semua Peran</option>
              {ROLES.map((r) => (
                <option key={r} value={r}>{ROLE_META[r].shortLabel}</option>
              ))}
            </select>
          </div>
          <div className="lg:col-span-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'SEMUA' | 'Aktif' | 'Nonaktif')}
              aria-label="Filter status"
              className={inputClass}
            >
              <option value="SEMUA">Semua Status</option>
              <option value="Aktif">Aktif</option>
              <option value="Nonaktif">Nonaktif</option>
            </select>
          </div>
          <div className="lg:col-span-3 flex items-center gap-2">
            <select
              value={wilayahFilter}
              onChange={(e) => setWilayahFilter(e.target.value)}
              aria-label="Filter wilayah akses"
              className={inputClass}
            >
              <option value="SEMUA_FILTER">Semua Batas Wilayah</option>
              <option value="ALL_REGION">Seluruh Kecamatan (14 Desa/Kel.)</option>
              {OFFICIAL_VILLAGES.map((v) => (
                <option key={v.kode} value={v.nama}>{v.nama}</option>
              ))}
            </select>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={resetFilters}
                title="Reset filter"
                className="p-2 rounded-lg border border-[#D0D5DD] dark:border-[#343B48] text-[#4B5563] dark:text-[#D1D5DB] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] shrink-0"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}

      <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden">
        {!loading && items.length > 0 && (
          <div className="px-4 py-2.5 border-b border-[#E4E7EC] dark:border-[#262B35] bg-[#F8F9FA]/60 dark:bg-[#1C2028]/40 flex flex-wrap items-center justify-between gap-2 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
            <span>
              Menampilkan <strong className="text-[#111827] dark:text-[#F3F4F6] tabular-nums">{filteredItems.length}</strong> dari{' '}
              <strong className="text-[#111827] dark:text-[#F3F4F6] tabular-nums">{items.length}</strong> akun terdaftar
            </span>
            <span className="tabular-nums">
              {items.filter((u) => u.statusAkun === 'Aktif').length} aktif · {items.filter((u) => u.statusAkun === 'Nonaktif').length} nonaktif · {items.filter((u) => Boolean(u.email)).length} email disetujui
            </span>
          </div>
        )}
        {loading ? (
          <TableSkeleton rows={5} cols={8} />
        ) : items.length === 0 ? (
          <EmptyState
            title="Belum ada pengguna"
            description="Tambahkan akun staf dari tombol Tambah Pengguna di kanan atas."
            action={
              <button type="button" onClick={openCreate} className={btnPrimary}>
                <Plus className="h-4 w-4" /> Tambah Pengguna
              </button>
            }
          />
        ) : filteredItems.length === 0 ? (
          <EmptyState
            title="Tidak ada akun yang cocok"
            description="Ubah kata kunci pencarian atau filter peran, status, dan wilayah."
            action={
              <button type="button" onClick={resetFilters} className={btnSecondary}>
                <RotateCcw className="h-4 w-4" /> Reset Filter
              </button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-xs font-medium text-[#4B5563] dark:text-[#9CA3AF] border-b border-[#E4E7EC] dark:border-[#262B35]">
                <tr>
                  <th className="px-4 py-2.5">Nama Lengkap</th>
                  <th className="px-4 py-2.5">Username</th>
                  <th className="px-4 py-2.5">Email Disetujui</th>
                  <th className="px-4 py-2.5">Peran</th>
                  <th className="px-4 py-2.5">Tingkat &amp; Wilayah Akses</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Terakhir Login</th>
                  <th className="px-4 py-2.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                {filteredItems.map((u) => {
                  const isSelf = u.username.toLowerCase() === user.username.toLowerCase();
                  const meta = ROLE_META[u.role];
                  const scopeInfo = formatScopeLabel(u.role, u.wilayahAkses);
                  return (
                    <tr key={u.idUser} className="hover:bg-[#F8F9FA]/70 dark:hover:bg-[#1C2028]/40 transition-colors">
                      <td className="px-4 py-2.5 font-medium text-[#111827] dark:text-[#F3F4F6]">
                        {u.namaLengkap}
                        {isSelf && (
                          <span className="ml-1.5 text-xs font-normal text-[#6B7280] dark:text-[#9CA3AF]">(Anda)</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-[#374151] dark:text-[#D1D5DB]">
                        @{u.username}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-[#4B5563] dark:text-[#9CA3AF]">
                        {u.email ? (
                          <span className="font-mono text-[#111827] dark:text-[#F3F4F6]">{u.email}</span>
                        ) : (
                          <span className="text-[#9CA3AF]">Tidak dibatasi</span>
                        )}
                      </td>
                      <td className={`px-4 py-2.5 text-xs font-semibold whitespace-nowrap ${meta.colorClass}`}>
                        {u.role}
                      </td>
                      <td className="px-4 py-2.5 text-xs">
                        <span className="font-semibold text-[#374151] dark:text-[#D1D5DB]">{scopeInfo.tier}</span>
                        <span className="mx-1.5 text-[#9CA3AF]">·</span>
                        <span className="text-[#4B5563] dark:text-[#9CA3AF]">{scopeInfo.scope}</span>
                      </td>
                      <td className="px-4 py-2.5 text-xs">
                        <StatusText status={u.statusAkun} />
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-[#6B7280] dark:text-[#9CA3AF] whitespace-nowrap">
                        {u.terakhirLogin || 'Belum pernah'}
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        {u.email && u.statusAkun === 'Aktif' && (
                          <button
                            type="button"
                            disabled={sharingUserId === u.idUser}
                            onClick={() => void handleShareSingle(u)}
                            className="p-1.5 rounded hover:bg-[#E4E7EC]/60 dark:hover:bg-[#262B35] text-[#1D4ED8] dark:text-[#60A5FA] disabled:opacity-50"
                            title={`Bagikan otomatis ke ${u.email} sebagai ${u.role === 'VIEWER' ? 'Viewer' : 'Editor'}`}
                          >
                            <Share2 className={`h-3.5 w-3.5 ${sharingUserId === u.idUser ? 'animate-pulse' : ''}`} />
                          </button>
                        )}
                        {!isSelf && (
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(u)}
                            className={`p-1.5 rounded hover:bg-[#E4E7EC]/60 dark:hover:bg-[#262B35] ${
                              u.statusAkun === 'Aktif'
                                ? 'text-[#B45309] dark:text-[#FBBF24]'
                                : 'text-[#15803D] dark:text-[#4ADE80]'
                            }`}
                            title={u.statusAkun === 'Aktif' ? 'Nonaktifkan akun' : 'Aktifkan akun'}
                          >
                            {u.statusAkun === 'Aktif' ? (
                              <UserX className="h-3.5 w-3.5" />
                            ) : (
                              <UserCheck className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setResetTarget(u);
                            setNewPassword('');
                            setResetError(null);
                            setShowResetPassword(false);
                            setCopiedKey(null);
                          }}
                          className="p-1.5 rounded hover:bg-[#E4E7EC]/60 dark:hover:bg-[#262B35] text-[#374151] dark:text-[#D1D5DB]"
                          title="Reset kata sandi"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(u)}
                          className="p-1.5 rounded hover:bg-[#E4E7EC]/60 dark:hover:bg-[#262B35] text-[#374151] dark:text-[#D1D5DB]"
                          title="Edit pengguna"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        {!isSelf && (
                          <button
                            type="button"
                            onClick={() => handleDelete(u)}
                            className="p-1.5 rounded hover:bg-[#FEF2F2] dark:hover:bg-[#2A1215] text-[#B91C1C] dark:text-[#F87171]"
                            title="Hapus akun"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add/Edit User Modal */}
      <Modal
        open={open}
        title={editing ? `Edit Pengguna · @${editing.username}` : 'Tambah Pengguna Baru'}
        subtitle={editing ? `ID: ${editing.idUser}` : 'Akun baru akan disimpan ke sheet USERS dengan kata sandi terenkripsi hash.'}
        onClose={() => setOpen(false)}
        maxWidth="max-w-lg"
        footer={
          <>
            <button type="button" onClick={() => setOpen(false)} className={btnSecondary}>Batal</button>
            <button type="submit" form="user-form" className={btnPrimary}>
              {editing ? 'Simpan Perubahan' : 'Buat Akun'}
            </button>
          </>
        }
      >
        <form id="user-form" onSubmit={handleSubmit} className="space-y-3.5">
          {formError && <ErrorBanner message={formError} />}
          <div>
            <label className={labelClass}>Nama Lengkap *</label>
            <input
              type="text"
              required
              value={form.namaLengkap}
              onChange={(e) => setForm({ ...form, namaLengkap: e.target.value })}
              placeholder="Contoh: Budi Santoso"
              className={inputClass}
            />
          </div>
          {!editing && (
            <>
              <div>
                <label className={labelClass}>Username *</label>
                <input
                  type="text"
                  required
                  value={form.username}
                  onChange={(e) => setForm({ ...form, username: e.target.value })}
                  placeholder="contoh: admin.cikupa"
                  className={`${inputClass} font-mono`}
                  autoComplete="off"
                />
                <p className="mt-1 text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                  Min. 3 karakter: huruf, angka, titik (.), underscore (_), atau strip (-).
                </p>
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                    Kata Sandi Awal (min. 8 karakter) *
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const generated = generateSecurePassword();
                      setForm((prev) => ({ ...prev, password: generated }));
                      setShowCreatePassword(true);
                      setCopiedKey(null);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C81E2B] dark:text-[#F87171] hover:underline cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3" /> Buat Sandi Acak
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showCreatePassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    className={`${inputClass} pr-20 font-mono`}
                    autoComplete="new-password"
                  />
                  <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                    {form.password && (
                      <button
                        type="button"
                        onClick={() => copyPassword(form.password, 'create')}
                        className="p-1 text-[#6B7280] hover:text-[#111827] dark:hover:text-white"
                        title="Salin kata sandi"
                      >
                        {copiedKey === 'create' ? <Check className="h-4 w-4 text-[#15803D]" /> : <Copy className="h-4 w-4" />}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowCreatePassword((v) => !v)}
                      className="p-1 text-[#6B7280] hover:text-[#111827] dark:hover:text-white"
                      title={showCreatePassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                    >
                      {showCreatePassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}
          <div>
            <label className={labelClass}>Peran *</label>
            <select
              value={form.role}
              disabled={editingIsSelf}
              onChange={(e) => handleRoleChange(e.target.value as UserRole)}
              className={inputClass}
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-[#6B7280] dark:text-[#9CA3AF] leading-relaxed">
              {ROLE_META[form.role].description}
            </p>
          </div>
          {needsVillage ? (
            <div>
              <label className={labelClass}>
                Wilayah Akses {form.role === 'ADMIN DPRt' ? '(Wajib 1 Desa/Kel.) *' : ''}
              </label>
              <select
                value={resolveDefaultVillage(form.role, form.wilayahAkses)}
                onChange={(e) => setForm({ ...form, wilayahAkses: e.target.value })}
                className={inputClass}
              >
                {form.role !== 'ADMIN DPRt' && (
                  <option value="SEMUA">SEMUA WILAYAH (14 Desa/Kel.)</option>
                )}
                {OFFICIAL_VILLAGES.map((v) => (
                  <option key={v.kode} value={v.nama}>
                    {v.nama} ({v.kode})
                  </option>
                ))}
              </select>
              {form.role === 'ADMIN DPRt' && (
                <p className="mt-1 text-[11px] text-[#0F766E] dark:text-[#2DD4BF]">
                  Akun Admin DPRt dibatasi hanya dapat melihat dan mengelola data di desa/kelurahan yang dipilih.
                </p>
              )}
            </div>
          ) : (
            <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-[#F8F9FA] dark:bg-[#1C2028] px-3 py-2.5 text-xs text-[#4B5563] dark:text-[#D1D5DB]">
              <span className="font-semibold">Wilayah Akses:</span> Otomatis mencakup seluruh 14 desa/kelurahan Kecamatan Cikupa (Tingkat DPC).
            </div>
          )}
          <div>
            <label className={labelClass}>Email Disetujui (opsional)</label>
            <input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="contoh: pengurus@gmail.com"
              className={`${inputClass} font-mono`}
              autoComplete="off"
            />
            <p className="mt-1 text-[11px] text-[#6B7280] dark:text-[#9CA3AF] leading-snug">
              Saat disimpan, spreadsheet di Google Drive otomatis dibagikan ke email ini sebagai{' '}
              <strong>{form.role === 'VIEWER' ? 'Viewer (Pelihat)' : 'Editor'}</strong> dan login diverifikasi cocok dengan email tersebut. Saat akun dinonaktifkan/dihapus, akses Drive otomatis dicabut.
            </p>
          </div>
          <div>
            <label className={labelClass}>Status Akun</label>
            <select
              value={form.statusAkun}
              disabled={editingIsSelf}
              onChange={(e) => setForm({ ...form, statusAkun: e.target.value as 'Aktif' | 'Nonaktif' })}
              className={inputClass}
            >
              <option value="Aktif">Aktif</option>
              <option value="Nonaktif">Nonaktif</option>
            </select>
            {editingIsSelf && (
              <p className="mt-1 text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                Peran dan status akun Anda sendiri tidak dapat diturunkan atau dinonaktifkan.
              </p>
            )}
          </div>
        </form>
      </Modal>

      {/* Reset Password Modal */}
      <Modal
        open={Boolean(resetTarget)}
        title={`Reset Kata Sandi · @${resetTarget?.username || ''}`}
        subtitle="Semua sesi login aktif akun ini akan otomatis dikeluarkan setelah reset."
        onClose={() => setResetTarget(null)}
        maxWidth="max-w-sm"
        footer={
          <>
            <button type="button" onClick={() => setResetTarget(null)} className={btnSecondary}>Batal</button>
            <button type="submit" form="reset-form" className={btnPrimary}>Reset Kata Sandi</button>
          </>
        }
      >
        <form id="reset-form" onSubmit={handleReset} className="space-y-3">
          {resetError && <ErrorBanner message={resetError} />}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                Kata Sandi Baru (min. 8 karakter) *
              </label>
              <button
                type="button"
                onClick={() => {
                  setNewPassword(generateSecurePassword());
                  setShowResetPassword(true);
                  setCopiedKey(null);
                  setResetError(null);
                }}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C81E2B] dark:text-[#F87171] hover:underline cursor-pointer"
              >
                <RefreshCw className="h-3 w-3" /> Acak
              </button>
            </div>
            <div className="relative">
              <input
                type={showResetPassword ? 'text' : 'password'}
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className={`${inputClass} pr-20 font-mono`}
                autoComplete="new-password"
              />
              <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                {newPassword && (
                  <button
                    type="button"
                    onClick={() => copyPassword(newPassword, 'reset')}
                    className="p-1 text-[#6B7280] hover:text-[#111827] dark:hover:text-white"
                    title="Salin kata sandi"
                  >
                    {copiedKey === 'reset' ? <Check className="h-4 w-4 text-[#15803D]" /> : <Copy className="h-4 w-4" />}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowResetPassword((v) => !v)}
                  className="p-1 text-[#6B7280] hover:text-[#111827] dark:hover:text-white"
                  title={showResetPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                >
                  {showResetPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>
        </form>
      </Modal>

      {/* Role Permission Matrix Modal */}
      <Modal
        open={guideOpen}
        title="Matriks Hak Akses 5 Peran"
        subtitle="Ringkasan izin dan batas wilayah akses yang diterapkan di seluruh modul SIMO PSI."
        onClose={() => setGuideOpen(false)}
        maxWidth="max-w-4xl"
        footer={
          <button type="button" onClick={() => setGuideOpen(false)} className={btnSecondary}>
            Tutup
          </button>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-[#4B5563] dark:text-[#9CA3AF] border-b border-[#E4E7EC] dark:border-[#262B35]">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Hak Akses</th>
                {ROLES.map((r) => (
                  <th key={r} className={`px-3 py-2.5 font-semibold text-center whitespace-nowrap ${ROLE_META[r].colorClass}`}>
                    {ROLE_META[r].shortLabel}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
              {[
                { label: 'Batas wilayah', value: (r: UserRole) => ROLE_META[r].scopeRule },
                { label: 'Lihat NIK penuh', check: (r: UserRole) => getPermissions({ role: r, wilayahAkses: 'SEMUA' }).canViewFullNik },
                { label: 'Tambah / edit anggota', check: (r: UserRole) => getPermissions({ role: r, wilayahAkses: 'SEMUA' }).canEditAnggota },
                { label: 'Hapus anggota', check: (r: UserRole) => getPermissions({ role: r, wilayahAkses: 'SEMUA' }).canDeleteAnggota },
                { label: 'Kelola pengurus DPC', check: (r: UserRole) => getPermissions({ role: r, wilayahAkses: 'SEMUA' }).canManageDpc },
                { label: 'Kelola pengurus DPRt', check: (r: UserRole) => getPermissions({ role: r, wilayahAkses: 'SEMUA' }).canManageDprt },
                { label: 'Kelola rapat', check: (r: UserRole) => getPermissions({ role: r, wilayahAkses: 'SEMUA' }).canManageRapat },
                { label: 'Kelola absensi', check: (r: UserRole) => getPermissions({ role: r, wilayahAkses: 'SEMUA' }).canManageAbsensi },
                { label: 'Impor data', check: (r: UserRole) => getPermissions({ role: r, wilayahAkses: 'SEMUA' }).canImport },
                { label: 'Ekspor laporan', check: (r: UserRole) => getPermissions({ role: r, wilayahAkses: 'SEMUA' }).canExport },
                { label: 'Lihat log aktivitas', check: (r: UserRole) => getPermissions({ role: r, wilayahAkses: 'SEMUA' }).canViewLogs },
                { label: 'Audit & migrasi', check: (r: UserRole) => getPermissions({ role: r, wilayahAkses: 'SEMUA' }).canAuditMigrate },
                { label: 'Kelola pengguna & sistem', check: (r: UserRole) => getPermissions({ role: r, wilayahAkses: 'SEMUA' }).canManageUsers },
              ].map((row) => (
                <tr key={row.label}>
                  <td className="px-3 py-2 font-medium text-[#111827] dark:text-[#F3F4F6] whitespace-nowrap">
                    {row.label}
                  </td>
                  {ROLES.map((r) => (
                    <td key={r} className="px-3 py-2 text-center">
                      {row.value ? (
                        <span className="text-[11px] text-[#4B5563] dark:text-[#9CA3AF]">{row.value(r)}</span>
                      ) : row.check?.(r) ? (
                        <span className="text-[#15803D] dark:text-[#4ADE80] font-semibold">Ya</span>
                      ) : (
                        <span className="text-[#9CA3AF]">—</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Modal>
    </div>
  );
}
