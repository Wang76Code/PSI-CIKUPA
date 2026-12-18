import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import type { DocumentSnapshot } from 'firebase/firestore';
import { Ban, Edit3, Loader2, Search, UserPlus } from 'lucide-react';
import {
  ACTIVE_STATUSES,
  ELECTION_ROLES,
  ELECTION_ROLE_DESCRIPTIONS,
  NATIONAL_SCOPE_CODE,
  SCOPE_LEVELS,
  SCOPE_LEVEL_LABELS,
  formatElectionScopeBadge,
  getElectionPermissions,
  isValidEmailAddress,
} from '../shared/electionSchema';
import type {
  ActiveStatus,
  ElectionInviteDoc,
  ElectionPermissions,
  ElectionRole,
  ElectionUserDoc,
  ScopeLevel,
} from '../shared/electionSchema';
import {
  createOrUpdateElectionInvite,
  formatUserFriendlyFirestoreError,
  listElectionInvites,
  listElectionUsers,
  revokeElectionInvite,
  updateElectionUser,
} from '../lib/firestoreClient';
import type { PageSharedProps } from '../lib/types';
import {
  CursorPagination,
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

const FS_NOTE = 'Perubahan ini akan langsung disimpan ke database Pemilu (Firestore).';

interface AksesPemiluProps extends PageSharedProps {
  electionUser: ElectionUserDoc;
  electionPermissions: ElectionPermissions;
}

function formatShortDate(iso?: string): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '—';
  }
}

export function AksesPemiluPage({
  electionUser,
  refreshKey,
  notify,
  confirm,
  onDataChanged,
}: AksesPemiluProps) {
  const [tab, setTab] = useState<'users' | 'invites'>('users');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Users cursor pagination
  const [users, setUsers] = useState<ElectionUserDoc[]>([]);
  const [userPageIdx, setUserPageIdx] = useState(0);
  const [userCursors, setUserCursors] = useState<Array<DocumentSnapshot | null>>([null]);
  const [userHasMore, setUserHasMore] = useState(false);

  // Invites cursor pagination
  const [invites, setInvites] = useState<ElectionInviteDoc[]>([]);
  const [invitePageIdx, setInvitePageIdx] = useState(0);
  const [inviteCursors, setInviteCursors] = useState<Array<DocumentSnapshot | null>>([null]);
  const [inviteHasMore, setInviteHasMore] = useState(false);

  // Edit user modal
  const [editUser, setEditUser] = useState<ElectionUserDoc | null>(null);
  const [editForm, setEditForm] = useState({
    namaLengkap: '',
    role: 'SAKSI TPS' as ElectionRole,
    scopeLevel: 'DESA' as ScopeLevel,
    scopeCode: '',
    scopeName: '',
    tpsId: '',
    status: 'Aktif' as ActiveStatus,
  });

  // Create invite modal
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteForm, setInviteForm] = useState({
    email: '',
    namaLengkap: '',
    role: 'SAKSI TPS' as ElectionRole,
    scopeLevel: 'KECAMATAN' as ScopeLevel,
    scopeCode: '360318',
    scopeName: 'CIKUPA',
    tpsId: '',
  });

  const loadUsers = useCallback(async (idx: number, cursor: DocumentSnapshot | null) => {
    setLoading(true);
    setError(null);
    try {
      const page = await listElectionUsers(50, cursor);
      setUsers(page.items);
      setUserHasMore(page.hasMore);
      setUserPageIdx(idx);
      setUserCursors((prev) => {
        const next = [...prev];
        next[idx + 1] = page.lastDoc;
        return next;
      });
    } catch (err) {
      setError(formatUserFriendlyFirestoreError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadInvites = useCallback(async (idx: number, cursor: DocumentSnapshot | null) => {
    setLoading(true);
    setError(null);
    try {
      const page = await listElectionInvites(50, cursor);
      setInvites(page.items);
      setInviteHasMore(page.hasMore);
      setInvitePageIdx(idx);
      setInviteCursors((prev) => {
        const next = [...prev];
        next[idx + 1] = page.lastDoc;
        return next;
      });
    } catch (err) {
      setError(formatUserFriendlyFirestoreError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'users') void loadUsers(0, null);
    else void loadInvites(0, null);
  }, [tab, refreshKey, loadUsers, loadInvites]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.namaLengkap.toLowerCase().includes(q) ||
        u.emailLower.includes(q) ||
        u.role.toLowerCase().includes(q) ||
        u.scopeName.toLowerCase().includes(q),
    );
  }, [users, search]);

  const filteredInvites = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return invites;
    return invites.filter(
      (i) =>
        i.namaLengkap.toLowerCase().includes(q) ||
        i.emailLower.includes(q) ||
        i.role.toLowerCase().includes(q) ||
        i.scopeName.toLowerCase().includes(q),
    );
  }, [invites, search]);

  const openEditUser = (u: ElectionUserDoc) => {
    setEditUser(u);
    setEditForm({
      namaLengkap: u.namaLengkap,
      role: u.role,
      scopeLevel: u.scopeLevel,
      scopeCode: u.scopeCode,
      scopeName: u.scopeName,
      tpsId: u.tpsId,
      status: u.status,
    });
  };

  const handleSaveUser = (e: FormEvent) => {
    e.preventDefault();
    if (!editUser) return;
    if (editUser.uid === electionUser.uid && (editForm.status !== 'Aktif' || editForm.role !== electionUser.role)) {
      notify('error', 'Anda tidak dapat menurunkan peran atau menonaktifkan akun Anda sendiri.');
      return;
    }
    if (editForm.scopeLevel !== 'NASIONAL' && !editForm.scopeCode.trim()) {
      notify('error', 'Isi kode cakupan wilayah untuk tingkat non-nasional.');
      return;
    }
    confirm({
      title: 'Perbarui Hak Akses Pengguna?',
      description: `${editForm.namaLengkap.trim()} (${editUser.email})\nPeran: ${editForm.role}\nStatus: ${editForm.status}`,
      footerNote: FS_NOTE,
      onConfirm: async () => {
        setSaving(true);
        try {
          await updateElectionUser(electionUser, editUser.uid, editForm);
          setEditUser(null);
          await loadUsers(0, null);
          onDataChanged();
          notify('success', 'Hak akses pengguna berhasil diperbarui.');
        } catch (err) {
          notify('error', formatUserFriendlyFirestoreError(err));
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const handleCreateInvite = (e: FormEvent) => {
    e.preventDefault();
    if (!isValidEmailAddress(inviteForm.email.trim())) {
      notify('error', 'Masukkan alamat email Google yang valid.');
      return;
    }
    if (inviteForm.scopeLevel !== 'NASIONAL' && !inviteForm.scopeCode.trim()) {
      notify('error', 'Isi kode cakupan wilayah (mis. 360318 untuk Kec. Cikupa atau kode desa/TPS).');
      return;
    }
    confirm({
      title: 'Simpan Undangan Akses?',
      description: `Mendaftarkan ${inviteForm.email.trim().toLowerCase()} sebagai ${inviteForm.role}.\nPengguna cukup klik "Masuk Modul Pemilu (Saksi / BAPILU)" dengan email Google tersebut untuk langsung aktif tanpa perlu akses Google Sheets.`,
      confirmLabel: 'Simpan Undangan',
      footerNote: FS_NOTE,
      onConfirm: async () => {
        setSaving(true);
        try {
          await createOrUpdateElectionInvite(electionUser, inviteForm);
          setInviteOpen(false);
          setInviteForm({
            email: '',
            namaLengkap: '',
            role: 'SAKSI TPS',
            scopeLevel: 'KECAMATAN',
            scopeCode: '360318',
            scopeName: 'CIKUPA',
            tpsId: '',
          });
          setTab('invites');
          await loadInvites(0, null);
          onDataChanged();
          notify('success', 'Undangan akses berhasil disimpan.');
        } catch (err) {
          notify('error', formatUserFriendlyFirestoreError(err));
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const handleRevoke = (inv: ElectionInviteDoc) => {
    confirm({
      title: 'Cabut Undangan Akses?',
      description: `Undangan untuk ${inv.emailLower} (${inv.role}) akan dibatalkan sehingga tidak dapat digunakan untuk masuk.`,
      confirmLabel: 'Cabut Undangan',
      destructive: true,
      footerNote: FS_NOTE,
      onConfirm: async () => {
        try {
          await revokeElectionInvite(electionUser, inv);
          await loadInvites(0, null);
          onDataChanged();
          notify('success', 'Undangan akses dicabut.');
        } catch (err) {
          notify('error', formatUserFriendlyFirestoreError(err));
        }
      },
    });
  };

  const roleMatrix = useMemo(
    () =>
      ELECTION_ROLES.map((role) => {
        const sample = getElectionPermissions({
          id: 's',
          uid: 's',
          email: 'a@b.c',
          emailLower: 'a@b.c',
          namaLengkap: 'x',
          role,
          scopeLevel: role === 'SUPER ADMINISTRATOR' || role === 'ADMINISTRATOR PARTAI' ? 'NASIONAL' : 'KECAMATAN',
          scopeCode: role === 'SUPER ADMINISTRATOR' || role === 'ADMINISTRATOR PARTAI' ? NATIONAL_SCOPE_CODE : '360318',
          scopeName: 'x',
          tpsId: '',
          status: 'Aktif',
          inviteId: '',
          updatedByUid: 's',
        });
        return { role, desc: ELECTION_ROLE_DESCRIPTIONS[role], perms: sample };
      }),
    [],
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-[#111827] dark:text-[#F3F4F6] tracking-tight">
            Akses Pemilu &amp; 12 Role
          </h1>
          <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">
            Kelola pengguna dan undangan Google Login untuk tim BAPILU &amp; Badan Saksi tanpa membagikan file Google Sheets organisasi.
          </p>
        </div>
        <button type="button" onClick={() => setInviteOpen(true)} className={`${btnPrimary} text-xs self-start sm:self-auto`}>
          <UserPlus className="h-4 w-4" />
          Undang Pengguna
        </button>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => (tab === 'users' ? void loadUsers(0, null) : void loadInvites(0, null))} />}

      <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E4E7EC] dark:border-[#262B35] flex flex-wrap items-center justify-between gap-2.5">
          <div className="inline-flex rounded-lg border border-[#E4E7EC] dark:border-[#262B35] p-0.5 bg-[#F8F9FA] dark:bg-[#1C2028]">
            <button
              type="button"
              onClick={() => { setTab('users'); setSearch(''); }}
              className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                tab === 'users' ? 'bg-white dark:bg-[#14171C] text-[#111827] dark:text-[#F3F4F6] shadow-xs' : 'text-[#4B5563] dark:text-[#9CA3AF]'
              }`}
            >
              Pengguna Aktif ({users.length})
            </button>
            <button
              type="button"
              onClick={() => { setTab('invites'); setSearch(''); }}
              className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                tab === 'invites' ? 'bg-white dark:bg-[#14171C] text-[#111827] dark:text-[#F3F4F6] shadow-xs' : 'text-[#4B5563] dark:text-[#9CA3AF]'
              }`}
            >
              Undangan Akses ({invites.length})
            </button>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="h-3.5 w-3.5 text-[#9CA3AF] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama, email, peran..."
              className={`${inputClass} pl-8 py-1.5 text-xs`}
            />
          </div>
        </div>

        {loading ? (
          <TableSkeleton rows={5} cols={6} />
        ) : tab === 'users' ? (
          filteredUsers.length === 0 ? (
            <EmptyState title="Belum tersedia" description="Tidak ada pengguna yang cocok." />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-xs text-[#4B5563] dark:text-[#9CA3AF] border-b border-[#E4E7EC] dark:border-[#262B35]">
                    <tr>
                      <th className="px-4 py-2.5 text-left font-medium">Nama &amp; Email</th>
                      <th className="px-4 py-2.5 text-left font-medium">Peran</th>
                      <th className="px-4 py-2.5 text-left font-medium">Cakupan Wilayah</th>
                      <th className="px-4 py-2.5 text-left font-medium">Status</th>
                      <th className="px-4 py-2.5 text-left font-medium">Diperbarui</th>
                      <th className="px-4 py-2.5 text-right font-medium">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                    {filteredUsers.map((u) => (
                      <tr key={u.id} className="hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028]/60">
                        <td className="px-4 py-2.5">
                          <p className="font-medium text-xs text-[#111827] dark:text-[#F3F4F6]">
                            {u.namaLengkap} {u.uid === electionUser.uid ? <span className="text-[#C81E2B]">(Anda)</span> : null}
                          </p>
                          <p className="font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">{u.emailLower}</p>
                        </td>
                        <td className="px-4 py-2.5 text-xs font-medium whitespace-nowrap">{u.role}</td>
                        <td className="px-4 py-2.5 text-xs text-[#4B5563] dark:text-[#D1D5DB]">
                          {formatElectionScopeBadge(u.scopeLevel, u.scopeName, u.scopeCode)}
                        </td>
                        <td className="px-4 py-2.5 text-xs"><StatusText status={u.status} /></td>
                        <td className="px-4 py-2.5 text-xs text-[#6B7280] dark:text-[#9CA3AF] whitespace-nowrap">{formatShortDate(u.updatedAt)}</td>
                        <td className="px-4 py-2.5 text-right">
                          <button type="button" onClick={() => openEditUser(u)} className="p-1.5 text-[#4B5563] hover:text-[#111827] dark:hover:text-white cursor-pointer" aria-label="Edit akses pengguna">
                            <Edit3 className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <CursorPagination
                pageIndex={userPageIdx}
                itemCount={users.length}
                pageSize={50}
                hasMore={userHasMore}
                loading={loading}
                onPrev={() => void loadUsers(Math.max(0, userPageIdx - 1), userCursors[Math.max(0, userPageIdx - 1)] ?? null)}
                onNext={() => void loadUsers(userPageIdx + 1, userCursors[userPageIdx + 1] ?? null)}
              />
            </>
          )
        ) : filteredInvites.length === 0 ? (
          <EmptyState
            title="Belum tersedia"
            description="Belum ada undangan akses. Klik Undang Pengguna untuk mendaftarkan email Google Saksi TPS atau tim BAPILU."
            action={
              <button type="button" onClick={() => setInviteOpen(true)} className={btnPrimary}>
                <UserPlus className="h-4 w-4" />
                Undang Pengguna
              </button>
            }
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-xs text-[#4B5563] dark:text-[#9CA3AF] border-b border-[#E4E7EC] dark:border-[#262B35]">
                  <tr>
                    <th className="px-4 py-2.5 text-left font-medium">Nama &amp; Email</th>
                    <th className="px-4 py-2.5 text-left font-medium">Peran</th>
                    <th className="px-4 py-2.5 text-left font-medium">Cakupan Wilayah</th>
                    <th className="px-4 py-2.5 text-left font-medium">Status</th>
                    <th className="px-4 py-2.5 text-left font-medium">Diundang</th>
                    <th className="px-4 py-2.5 text-right font-medium">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                  {filteredInvites.map((inv) => (
                    <tr key={inv.id} className="hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028]/60">
                      <td className="px-4 py-2.5">
                        <p className="font-medium text-xs text-[#111827] dark:text-[#F3F4F6]">{inv.namaLengkap}</p>
                        <p className="font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">{inv.emailLower}</p>
                      </td>
                      <td className="px-4 py-2.5 text-xs font-medium whitespace-nowrap">{inv.role}</td>
                      <td className="px-4 py-2.5 text-xs text-[#4B5563] dark:text-[#D1D5DB]">
                        {formatElectionScopeBadge(inv.scopeLevel, inv.scopeName, inv.scopeCode)}
                      </td>
                      <td className="px-4 py-2.5 text-xs"><StatusText status={inv.status} /></td>
                      <td className="px-4 py-2.5 text-xs text-[#6B7280] dark:text-[#9CA3AF] whitespace-nowrap">{formatShortDate(inv.createdAt)}</td>
                      <td className="px-4 py-2.5 text-right">
                        {inv.status === 'Menunggu' ? (
                          <button type="button" onClick={() => handleRevoke(inv)} className="p-1.5 text-[#6B7280] hover:text-[#B91C1C] cursor-pointer" title="Cabut undangan" aria-label="Cabut undangan">
                            <Ban className="h-4 w-4" />
                          </button>
                        ) : (
                          <span className="text-xs text-[#9CA3AF]">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <CursorPagination
              pageIndex={invitePageIdx}
              itemCount={invites.length}
              pageSize={50}
              hasMore={inviteHasMore}
              loading={loading}
              onPrev={() => void loadInvites(Math.max(0, invitePageIdx - 1), inviteCursors[Math.max(0, invitePageIdx - 1)] ?? null)}
              onNext={() => void loadInvites(invitePageIdx + 1, inviteCursors[invitePageIdx + 1] ?? null)}
            />
          </>
        )}
      </div>

      {/* Collapsible 12-role matrix */}
      <details className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden">
        <summary className="px-4 py-3 text-sm font-semibold text-[#111827] dark:text-[#F3F4F6] cursor-pointer select-none">
          Referensi Matriks 12 Role &amp; Kewenangan (Gelombang 1)
        </summary>
        <div className="overflow-x-auto border-t border-[#E4E7EC] dark:border-[#262B35]">
          <table className="w-full text-xs">
            <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-[#4B5563] dark:text-[#9CA3AF] border-b border-[#E4E7EC] dark:border-[#262B35]">
              <tr>
                <th className="px-4 py-2 text-left font-medium">Peran</th>
                <th className="px-3 py-2 text-center font-medium">Periode &amp; Partai</th>
                <th className="px-3 py-2 text-center font-medium">Wilayah &amp; TPS</th>
                <th className="px-3 py-2 text-center font-medium">Akses 12 Role</th>
                <th className="px-3 py-2 text-center font-medium">Log Audit</th>
                <th className="px-4 py-2 text-left font-medium">Ringkasan Kewenangan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
              {roleMatrix.map((r) => (
                <tr key={r.role}>
                  <td className="px-4 py-2 font-medium whitespace-nowrap">{r.role}</td>
                  <td className="px-3 py-2 text-center">{r.perms.canManagePeriods ? 'Ya' : 'Baca'}</td>
                  <td className="px-3 py-2 text-center">{r.perms.canManageTps ? 'Ya (sesuai cakupan)' : 'Baca'}</td>
                  <td className="px-3 py-2 text-center">{r.perms.canManageElectionUsers ? 'Ya' : '—'}</td>
                  <td className="px-3 py-2 text-center">{r.perms.canViewAuditLogs ? 'Ya' : '—'}</td>
                  <td className="px-4 py-2 text-[#6B7280] dark:text-[#9CA3AF]">{r.desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      {/* Edit User Modal */}
      <Modal
        open={Boolean(editUser)}
        title="Ubah Hak Akses Pengguna"
        subtitle={editUser?.emailLower}
        onClose={() => setEditUser(null)}
        maxWidth="max-w-lg"
        footer={
          <>
            <button type="button" onClick={() => setEditUser(null)} className={btnSecondary}>Batal</button>
            <button type="submit" form="edit-el-user" disabled={saving} className={btnPrimary}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Simpan Perubahan
            </button>
          </>
        }
      >
        <form id="edit-el-user" onSubmit={handleSaveUser} className="space-y-3.5">
          <div>
            <label className={labelClass}>Nama Lengkap *</label>
            <input type="text" required minLength={2} maxLength={160} value={editForm.namaLengkap} onChange={(e) => setEditForm({ ...editForm, namaLengkap: e.target.value })} className={inputClass} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Peran *</label>
              <select value={editForm.role} onChange={(e) => setEditForm({ ...editForm, role: e.target.value as ElectionRole })} className={inputClass}>
                {ELECTION_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <div>
              <label className={labelClass}>Status Akun *</label>
              <select value={editForm.status} onChange={(e) => setEditForm({ ...editForm, status: e.target.value as ActiveStatus })} className={inputClass}>
                {ACTIVE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          </div>
          <p className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF] leading-snug">
            {ELECTION_ROLE_DESCRIPTIONS[editForm.role]}
          </p>
          <div>
            <label className={labelClass}>Tingkat Cakupan Wilayah *</label>
            <select
              value={editForm.scopeLevel}
              onChange={(e) => {
                const lvl = e.target.value as ScopeLevel;
                setEditForm({
                  ...editForm,
                  scopeLevel: lvl,
                  scopeCode: lvl === 'NASIONAL' ? NATIONAL_SCOPE_CODE : editForm.scopeCode === NATIONAL_SCOPE_CODE ? '' : editForm.scopeCode,
                  scopeName: lvl === 'NASIONAL' ? 'Nasional (Semua Wilayah)' : editForm.scopeName,
                });
              }}
              className={inputClass}
            >
              {SCOPE_LEVELS.map((l) => <option key={l} value={l}>{SCOPE_LEVEL_LABELS[l]}</option>)}
            </select>
          </div>
          {editForm.scopeLevel !== 'NASIONAL' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={labelClass}>Kode Wilayah / TPS *</label>
                <input type="text" required maxLength={64} value={editForm.scopeCode} onChange={(e) => setEditForm({ ...editForm, scopeCode: e.target.value })} placeholder="360318 / 360318-BTJ" className={inputClass} />
              </div>
              <div>
                <label className={labelClass}>Nama Wilayah *</label>
                <input type="text" required maxLength={160} value={editForm.scopeName} onChange={(e) => setEditForm({ ...editForm, scopeName: e.target.value })} placeholder="CIKUPA / BITUNG JAYA" className={inputClass} />
              </div>
            </div>
          )}
        </form>
      </Modal>

      {/* Invite Modal */}
      <Modal
        open={inviteOpen}
        title="Undang Pengguna Modul Pemilu"
        subtitle="Akses aktif otomatis saat pengguna masuk dengan email Google yang didaftarkan."
        onClose={() => setInviteOpen(false)}
        maxWidth="max-w-lg"
        footer={
          <>
            <button type="button" onClick={() => setInviteOpen(false)} className={btnSecondary}>Batal</button>
            <button type="submit" form="invite-form" disabled={saving} className={btnPrimary}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Simpan Undangan
            </button>
          </>
        }
      >
        <form id="invite-form" onSubmit={handleCreateInvite} className="space-y-3.5">
          <div>
            <label className={labelClass}>Email Akun Google *</label>
            <input type="email" required maxLength={200} value={inviteForm.email} onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })} placeholder="nama.saksi@gmail.com" className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>Nama Lengkap *</label>
            <input type="text" required minLength={2} maxLength={160} value={inviteForm.namaLengkap} onChange={(e) => setInviteForm({ ...inviteForm, namaLengkap: e.target.value })} placeholder="Nama petugas / pengurus" className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>Peran *</label>
            <select value={inviteForm.role} onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value as ElectionRole })} className={inputClass}>
              {ELECTION_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
            <p className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF] mt-1 leading-snug">
              {ELECTION_ROLE_DESCRIPTIONS[inviteForm.role]}
            </p>
          </div>
          <div>
            <label className={labelClass}>Tingkat Cakupan Wilayah *</label>
            <select
              value={inviteForm.scopeLevel}
              onChange={(e) => {
                const lvl = e.target.value as ScopeLevel;
                setInviteForm({
                  ...inviteForm,
                  scopeLevel: lvl,
                  scopeCode: lvl === 'NASIONAL' ? NATIONAL_SCOPE_CODE : inviteForm.scopeCode === NATIONAL_SCOPE_CODE ? '' : inviteForm.scopeCode,
                  scopeName: lvl === 'NASIONAL' ? 'Nasional (Semua Wilayah)' : inviteForm.scopeName,
                });
              }}
              className={inputClass}
            >
              {SCOPE_LEVELS.map((l) => <option key={l} value={l}>{SCOPE_LEVEL_LABELS[l]}</option>)}
            </select>
          </div>
          {inviteForm.scopeLevel !== 'NASIONAL' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={labelClass}>Kode Wilayah / TPS *</label>
                <input type="text" required maxLength={64} value={inviteForm.scopeCode} onChange={(e) => setInviteForm({ ...inviteForm, scopeCode: e.target.value })} placeholder="360318 / 360318-BTJ" className={inputClass} />
              </div>
              <div>
                <label className={labelClass}>Nama Wilayah *</label>
                <input type="text" required maxLength={160} value={inviteForm.scopeName} onChange={(e) => setInviteForm({ ...inviteForm, scopeName: e.target.value })} placeholder="CIKUPA" className={inputClass} />
              </div>
            </div>
          )}
          {inviteForm.scopeLevel === 'TPS' && (
            <div>
              <label className={labelClass}>ID Dokumen TPS (opsional)</label>
              <input type="text" maxLength={128} value={inviteForm.tpsId} onChange={(e) => setInviteForm({ ...inviteForm, tpsId: e.target.value })} placeholder="Isi KODE TPS pada kolom Kode Wilayah di atas" className={inputClass} />
            </div>
          )}
        </form>
      </Modal>
    </div>
  );
}
