import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, Check, Copy, Pencil, Plus, RefreshCw, ScrollText, ShieldCheck, UserPlus } from 'lucide-react';
import {
  COORD_ROLES,
  formatCoordScopeBadge,
  getCoordPermissions,
  isDpcWideRole,
} from '../shared/coordinationSchema';
import type {
  CoordActiveStatus,
  CoordAuditLogDoc,
  CoordInviteDoc,
  CoordNotificationDoc,
  CoordRole,
  CoordScopeLevel,
  CoordUserDoc,
} from '../shared/coordinationSchema';
import { OFFICIAL_VILLAGES } from '../shared/schema';
import {
  createCoordInvite,
  listCoordAuditLogs,
  listCoordInvites,
  listCoordNotifications,
  listCoordUsers,
  markNotificationRead,
  revokeCoordInvite,
  updateCoordInvite,
  updateCoordUserRole,
} from '../lib/coordinationClient';
import { formatUserFriendlyFirestoreError } from '../lib/firestoreClient';
import { ConfirmRequest, ErrorBanner, Modal, StatusText } from '../components/UiPrimitives';

type Tab = 'pengguna' | 'undangan' | 'notifikasi' | 'audit' | 'matriks';

export function AksesKoordinasiPage({
  coordUser,
  notify,
  confirm,
  onNotificationsChanged,
}: {
  coordUser: CoordUserDoc;
  notify: (type: 'success' | 'error' | 'info', msg: string) => void;
  confirm: (req: ConfirmRequest) => void;
  onNotificationsChanged?: () => void;
}) {
  const perms = useMemo(() => getCoordPermissions(coordUser), [coordUser]);
  const [tab, setTab] = useState<Tab>(perms.canManageUsers ? 'pengguna' : 'notifikasi');
  const [loading, setLoading] = useState(true);

  const [users, setUsers] = useState<CoordUserDoc[]>([]);
  const [invites, setInvites] = useState<CoordInviteDoc[]>([]);
  const [notifs, setNotifs] = useState<CoordNotificationDoc[]>([]);
  const [logs, setLogs] = useState<CoordAuditLogDoc[]>([]);

  // Invite modal
  const [invOpen, setInvOpen] = useState(false);
  const [editingInvite, setEditingInvite] = useState<CoordInviteDoc | null>(null);
  const [invError, setInvError] = useState<string | null>(null);
  const [invBusy, setInvBusy] = useState(false);
  const [invForm, setInvForm] = useState({
    email: '',
    namaLengkap: '',
    role: 'Sekretaris DPRt' as CoordRole,
    scopeLevel: 'DPRT' as CoordScopeLevel,
    villageCode: '',
    villageName: '',
    jabatan: '',
    noTelepon: '',
  });

  // Edit user modal
  const [editUser, setEditUser] = useState<CoordUserDoc | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [editForm, setEditForm] = useState({
    namaLengkap: '',
    role: 'Anggota' as CoordRole,
    scopeLevel: 'DPRT' as CoordScopeLevel,
    villageCode: '',
    villageName: '',
    jabatan: '',
    noTelepon: '',
    status: 'Aktif' as CoordActiveStatus,
  });

  const copyInviteGuide = async (inv: { email: string; namaLengkap: string; role: CoordRole; villageName?: string }) => {
    const appUrl = typeof window !== 'undefined' ? window.location.origin : '';
    const text = [
      'Undangan Akses Modul Koordinasi & Rapat PSI DPC Cikupa',
      `Nama: ${inv.namaLengkap}`,
      `Email Google: ${inv.email}`,
      `Peran: ${inv.role} (${inv.villageName || 'Seluruh DPC Cikupa'})`,
      appUrl ? `Tautan: ${appUrl}` : null,
      '',
      'Langkah masuk: Buka tautan di atas, klik "Masuk Modul Pemilu / Koordinasi" (atau "Sign in with Google") memakai email tersebut, lalu klik "Aktifkan Modul Rapat".',
    ]
      .filter((line) => line !== null)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      notify('success', `Panduan login untuk ${inv.email} disalin.`);
    } catch {
      notify('error', 'Gagal menyalin panduan login.');
    }
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [u, n] = await Promise.all([
        listCoordUsers(coordUser),
        listCoordNotifications(coordUser),
      ]);
      setUsers(u);
      setNotifs(n);
      if (perms.canManageUsers) {
        setInvites(await listCoordInvites());
      }
      if (perms.canViewAuditLogs) {
        setLogs(await listCoordAuditLogs(200));
      }
    } catch (err) {
      notify('error', formatUserFriendlyFirestoreError(err));
    } finally {
      setLoading(false);
    }
  }, [coordUser, perms.canManageUsers, perms.canViewAuditLogs, notify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const unreadCount = notifs.filter((n) => !n.isReadByUids.includes(coordUser.uid)).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-[#111827] dark:text-[#F3F4F6]">
            Akses RBAC (10 Peran), Notifikasi & Audit Log
          </h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Profil aktif: <strong>{coordUser.namaLengkap}</strong> · {coordUser.role} ({formatCoordScopeBadge(coordUser)})
          </p>
        </div>
        <div className="flex items-center gap-2">
          {perms.canManageUsers && (
            <button
              type="button"
              onClick={() => {
                setEditingInvite(null);
                setInvError(null);
                setInvForm({
                  email: '',
                  namaLengkap: '',
                  role: 'Ketua DPRt',
                  scopeLevel: 'DPRT',
                  villageCode: OFFICIAL_VILLAGES[0].kode,
                  villageName: OFFICIAL_VILLAGES[0].nama,
                  jabatan: 'Ketua DPRt',
                  noTelepon: '',
                });
                setInvOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C81E2B] text-white text-xs font-semibold cursor-pointer"
            >
              <UserPlus className="h-3.5 w-3.5" /> Undang Pengguna
            </button>
          )}
          <button type="button" onClick={loadData} className="p-1.5 rounded-lg border hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] cursor-pointer">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 p-1 rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C]">
        {([
          ['pengguna', 'Pengguna Aktif', ShieldCheck, true],
          ['undangan', 'Undangan Email', Plus, perms.canManageUsers],
          ['notifikasi', `Notifikasi${unreadCount > 0 ? ` (${unreadCount})` : ''}`, Bell, true],
          ['audit', 'Audit Log & Riwayat Login', ScrollText, perms.canViewAuditLogs],
          ['matriks', 'Matriks 10 Peran', ShieldCheck, true],
        ] as const)
          .filter(([, , , visible]) => visible)
          .map(([k, lbl, Icon]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                tab === k ? 'bg-[#C81E2B] text-white' : 'text-[#4B5563] dark:text-[#D1D5DB] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {lbl}
            </button>
          ))}
      </div>

      <div className="rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-x-auto">
        {tab === 'pengguna' && (
          <table className="w-full text-xs text-left">
            <thead className="bg-[#F8F9FA] dark:bg-[#0D0F12] border-b">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Nama</th>
                <th className="px-4 py-2.5 font-semibold">Email Google</th>
                <th className="px-4 py-2.5 font-semibold">Peran RBAC</th>
                <th className="px-4 py-2.5 font-semibold">Cakupan Wilayah</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
                {perms.canManageUsers && <th className="px-4 py-2.5 font-semibold text-right">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
              {users.map((u) => (
                <tr key={u.uid}>
                  <td className="px-4 py-2.5 font-medium">{u.namaLengkap}</td>
                  <td className="px-4 py-2.5 font-mono text-[11px]">{u.email}</td>
                  <td className="px-4 py-2.5">{u.role}</td>
                  <td className="px-4 py-2.5">{u.villageName || 'Seluruh DPC Cikupa'}</td>
                  <td className="px-4 py-2.5"><StatusText status={u.status} /></td>
                  {perms.canManageUsers && (
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setEditError(null);
                          setEditUser(u);
                          setEditForm({
                            namaLengkap: u.namaLengkap,
                            role: u.role,
                            scopeLevel: u.scopeLevel,
                            villageCode: u.villageCode || OFFICIAL_VILLAGES[0].kode,
                            villageName: u.villageName || OFFICIAL_VILLAGES[0].nama,
                            jabatan: u.jabatan,
                            noTelepon: u.noTelepon,
                            status: u.status,
                          });
                        }}
                        className="text-[#C81E2B] font-semibold hover:underline cursor-pointer"
                      >
                        Ubah Akses
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {tab === 'undangan' && (
          <table className="w-full text-xs text-left">
            <thead className="bg-[#F8F9FA] dark:bg-[#0D0F12] border-b">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Email Diundang</th>
                <th className="px-4 py-2.5 font-semibold">Nama</th>
                <th className="px-4 py-2.5 font-semibold">Peran</th>
                <th className="px-4 py-2.5 font-semibold">Wilayah</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
                <th className="px-4 py-2.5 font-semibold text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
              {invites.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-[#6B7280]">Belum ada undangan akses.</td></tr>
              ) : (
                invites.map((inv) => (
                  <tr key={inv.id}>
                    <td className="px-4 py-2.5 font-mono text-[11px]">{inv.email}</td>
                    <td className="px-4 py-2.5">{inv.namaLengkap}</td>
                    <td className="px-4 py-2.5">{inv.role}</td>
                    <td className="px-4 py-2.5">{inv.villageName || 'Seluruh DPC'}</td>
                    <td className="px-4 py-2.5"><StatusText status={inv.status} /></td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-2">
                      {inv.status === 'Menunggu' && (
                        <>
                          <button
                            type="button"
                            onClick={() => void copyInviteGuide(inv)}
                            className="inline-flex items-center gap-1 text-[#1D4ED8] dark:text-[#60A5FA] font-medium hover:underline cursor-pointer"
                            title="Salin panduan login"
                          >
                            <Copy className="h-3 w-3" /> Salin
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingInvite(inv);
                              setInvError(null);
                              setInvForm({
                                email: inv.email,
                                namaLengkap: inv.namaLengkap,
                                role: inv.role,
                                scopeLevel: inv.scopeLevel,
                                villageCode: inv.villageCode || OFFICIAL_VILLAGES[0].kode,
                                villageName: inv.villageName || OFFICIAL_VILLAGES[0].nama,
                                jabatan: inv.jabatan,
                                noTelepon: inv.noTelepon,
                              });
                              setInvOpen(true);
                            }}
                            className="inline-flex items-center gap-1 text-[#374151] dark:text-[#D1D5DB] font-medium hover:underline cursor-pointer"
                          >
                            <Pencil className="h-3 w-3" /> Ubah
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              confirm({
                                title: 'Cabut Undangan Akses',
                                description: `Cabut undangan untuk ${inv.email}?`,
                                destructive: true,
                                footerNote: 'Tercatat permanen pada audit log.',
                                onConfirm: async () => {
                                  try {
                                    await revokeCoordInvite(coordUser, inv);
                                    notify('success', 'Undangan dicabut.');
                                    await loadData();
                                  } catch (err) {
                                    notify('error', formatUserFriendlyFirestoreError(err));
                                  }
                                },
                              })
                            }
                            className="text-[#B91C1C] font-medium hover:underline cursor-pointer"
                          >
                            Cabut
                          </button>
                        </>
                      )}
                      {inv.status === 'Dicabut' && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingInvite(inv);
                            setInvError(null);
                            setInvForm({
                              email: inv.email,
                              namaLengkap: inv.namaLengkap,
                              role: inv.role,
                              scopeLevel: inv.scopeLevel,
                              villageCode: inv.villageCode || OFFICIAL_VILLAGES[0].kode,
                              villageName: inv.villageName || OFFICIAL_VILLAGES[0].nama,
                              jabatan: inv.jabatan,
                              noTelepon: inv.noTelepon,
                            });
                            setInvOpen(true);
                          }}
                          className="text-[#C81E2B] font-medium hover:underline cursor-pointer"
                        >
                          Undang Ulang
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {tab === 'notifikasi' && (
          <div className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
            {notifs.length === 0 ? (
              <p className="p-8 text-center text-xs text-[#6B7280]">Belum ada notifikasi kegiatan.</p>
            ) : (
              notifs.map((n) => {
                const isRead = n.isReadByUids.includes(coordUser.uid);
                return (
                  <div key={n.id} className={`p-4 flex items-start justify-between gap-3 text-xs ${isRead ? 'opacity-70' : 'bg-[#FEF2F2]/40 dark:bg-[#2F1518]/20'}`}>
                    <div>
                      <p className="text-[11px] font-semibold text-[#C81E2B]">{n.type}</p>
                      <p className="font-semibold text-[#111827] dark:text-[#F3F4F6] mt-0.5">{n.title}</p>
                      <p className="text-[#4B5563] dark:text-[#D1D5DB] mt-0.5">{n.message}</p>
                    </div>
                    {!isRead && (
                      <button
                        type="button"
                        onClick={async () => {
                          await markNotificationRead(coordUser, n);
                          await loadData();
                          onNotificationsChanged?.();
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] font-medium shrink-0 cursor-pointer"
                      >
                        <Check className="h-3 w-3" /> Tandai Dibaca
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {tab === 'audit' && (
          <table className="w-full text-xs text-left">
            <thead className="bg-[#F8F9FA] dark:bg-[#0D0F12] border-b">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Modul</th>
                <th className="px-4 py-2.5 font-semibold">Aksi</th>
                <th className="px-4 py-2.5 font-semibold">Ringkasan</th>
                <th className="px-4 py-2.5 font-semibold">Pelaku</th>
                <th className="px-4 py-2.5 font-semibold">Peran</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
              {logs.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-[#6B7280]">Belum ada catatan audit.</td></tr>
              ) : (
                logs.map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-2 font-mono text-[11px]">{l.module}</td>
                    <td className="px-4 py-2 font-semibold">{l.action}</td>
                    <td className="px-4 py-2">{l.summary}</td>
                    <td className="px-4 py-2 font-mono text-[11px]">{l.actorEmail}</td>
                    <td className="px-4 py-2">{l.actorRole}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {tab === 'matriks' && (
          <table className="w-full text-xs text-left">
            <thead className="bg-[#F8F9FA] dark:bg-[#0D0F12] border-b">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Peran RBAC</th>
                <th className="px-3 py-2.5 font-semibold">Cakupan</th>
                <th className="px-3 py-2.5 font-semibold">Kelola Akses</th>
                <th className="px-3 py-2.5 font-semibold">CRUD Rapat</th>
                <th className="px-3 py-2.5 font-semibold">Sahkan Notulen</th>
                <th className="px-3 py-2.5 font-semibold">Soft Delete</th>
                <th className="px-3 py-2.5 font-semibold">Audit Log</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
              {COORD_ROLES.map((r) => {
                const p = getCoordPermissions({ ...coordUser, role: r, status: 'Aktif' });
                return (
                  <tr key={r}>
                    <td className="px-3 py-2 font-medium">{r}</td>
                    <td className="px-3 py-2">{isDpcWideRole(r) ? 'DPC Cikupa' : 'Wilayah DPRt'}</td>
                    <td className="px-3 py-2">{p.canManageUsers ? 'Ya' : '—'}</td>
                    <td className="px-3 py-2">{p.canCreateMeeting ? 'Ya' : 'Baca'}</td>
                    <td className="px-3 py-2">{p.canApproveMinutes ? 'Ya' : '—'}</td>
                    <td className="px-3 py-2">{p.canSoftDeleteMeeting ? 'Ya' : '—'}</td>
                    <td className="px-3 py-2">{p.canViewAuditLogs ? 'Ya' : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Invite Modal */}
      <Modal
        open={invOpen}
        onClose={() => !invBusy && setInvOpen(false)}
        title={editingInvite ? `Ubah Undangan · ${editingInvite.email}` : 'Undang Pengguna Modul Koordinasi & Rapat'}
        subtitle="Pengguna masuk menggunakan akun Google terverifikasi dengan email ini untuk mengaktifkan peran secara otomatis."
        footer={
          <>
            <button type="button" disabled={invBusy} onClick={() => setInvOpen(false)} className="px-3 py-1.5 rounded-lg border text-xs cursor-pointer disabled:opacity-50">Batal</button>
            <button
              type="button"
              disabled={invBusy}
              onClick={async () => {
                setInvError(null);
                const cleanEmail = invForm.email.replace(/[\u200B-\u200D\uFEFF]/g, '').trim().toLowerCase();
                if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || invForm.namaLengkap.trim().length < 2) {
                  setInvError('Email Google valid dan nama lengkap (minimal 2 karakter) wajib diisi.');
                  return;
                }
                const dpc = isDpcWideRole(invForm.role);
                const villageObj = OFFICIAL_VILLAGES.find((x) => x.kode === invForm.villageCode) ?? OFFICIAL_VILLAGES[0];
                const villageCode = dpc ? '' : villageObj.kode;
                const villageName = dpc ? 'SEMUA' : villageObj.nama;
                setInvBusy(true);
                try {
                  if (editingInvite) {
                    await updateCoordInvite(coordUser, editingInvite, {
                      namaLengkap: invForm.namaLengkap,
                      role: invForm.role,
                      organizationId: dpc ? 'ORG_DPC_CIKUPA' : `ORG_DPRT_${villageCode}`,
                      scopeLevel: dpc ? 'DPC' : 'DPRT',
                      villageCode,
                      villageName,
                      jabatan: invForm.jabatan || invForm.role,
                      noTelepon: invForm.noTelepon,
                      status: 'Menunggu',
                    });
                    notify('success', `Undangan untuk ${cleanEmail} diperbarui & aktif.`);
                  } else {
                    await createCoordInvite(coordUser, {
                      ...invForm,
                      email: cleanEmail,
                      organizationId: dpc ? 'ORG_DPC_CIKUPA' : `ORG_DPRT_${villageCode}`,
                      scopeLevel: dpc ? 'DPC' : 'DPRT',
                      villageCode,
                      villageName,
                      jabatan: invForm.jabatan || invForm.role,
                    });
                    notify('success', `Undangan akses dibuat untuk ${cleanEmail}.`);
                  }
                  setInvOpen(false);
                  await loadData();
                  void copyInviteGuide({
                    email: cleanEmail,
                    namaLengkap: invForm.namaLengkap.trim(),
                    role: invForm.role,
                    villageName: dpc ? 'Seluruh DPC Cikupa' : villageName,
                  });
                } catch (err) {
                  const msg = err instanceof Error && err.message.includes('sudah pernah mengaktifkan')
                    ? err.message
                    : formatUserFriendlyFirestoreError(err);
                  setInvError(msg);
                  notify('error', msg);
                } finally {
                  setInvBusy(false);
                }
              }}
              className="px-4 py-1.5 rounded-lg bg-[#C81E2B] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {invBusy ? 'Menyimpan...' : editingInvite ? 'Simpan Undangan' : 'Buat Undangan'}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          {invError && <ErrorBanner message={invError} />}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-medium mb-1">Email Google *</label>
              <input
                type="email"
                disabled={Boolean(editingInvite)}
                value={invForm.email}
                onChange={(e) => setInvForm({ ...invForm, email: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12] disabled:opacity-60"
                placeholder="nama@gmail.com"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Nama Lengkap *</label>
              <input value={invForm.namaLengkap} onChange={(e) => setInvForm({ ...invForm, namaLengkap: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
            </div>
            <div>
              <label className="block font-medium mb-1">Peran RBAC</label>
              <select value={invForm.role} onChange={(e) => setInvForm({ ...invForm, role: e.target.value as CoordRole })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]">
                {COORD_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            {!isDpcWideRole(invForm.role) && (
              <div>
                <label className="block font-medium mb-1">Wilayah DPRt</label>
                <select
                  value={invForm.villageCode}
                  onChange={(e) => {
                    const v = OFFICIAL_VILLAGES.find((x) => x.kode === e.target.value);
                    setInvForm({ ...invForm, villageCode: e.target.value, villageName: v?.nama || '' });
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]"
                >
                  {OFFICIAL_VILLAGES.map((v) => <option key={v.kode} value={v.kode}>DPRt {v.nama}</option>)}
                </select>
              </div>
            )}
            <div>
              <label className="block font-medium mb-1">Jabatan</label>
              <input value={invForm.jabatan} onChange={(e) => setInvForm({ ...invForm, jabatan: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
            </div>
            <div>
              <label className="block font-medium mb-1">No. Telepon / WA</label>
              <input value={invForm.noTelepon} onChange={(e) => setInvForm({ ...invForm, noTelepon: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
            </div>
          </div>
        </div>
      </Modal>

      {/* Edit User Role Modal */}
      <Modal
        open={Boolean(editUser)}
        onClose={() => !editBusy && setEditUser(null)}
        title="Ubah Akses Pengguna"
        subtitle={editUser?.email}
        footer={
          <>
            <button type="button" disabled={editBusy} onClick={() => setEditUser(null)} className="px-3 py-1.5 rounded-lg border text-xs cursor-pointer disabled:opacity-50">Batal</button>
            <button
              type="button"
              disabled={editBusy}
              onClick={async () => {
                if (!editUser) return;
                setEditError(null);
                if (editForm.namaLengkap.trim().length < 2) {
                  setEditError('Nama lengkap minimal 2 karakter.');
                  return;
                }
                const dpc = isDpcWideRole(editForm.role);
                const villageObj = OFFICIAL_VILLAGES.find((x) => x.kode === editForm.villageCode) ?? OFFICIAL_VILLAGES[0];
                setEditBusy(true);
                try {
                  await updateCoordUserRole(coordUser, editUser, {
                    ...editForm,
                    organizationId: dpc ? 'ORG_DPC_CIKUPA' : `ORG_DPRT_${villageObj.kode}`,
                    scopeLevel: dpc ? 'DPC' : 'DPRT',
                    villageCode: dpc ? '' : villageObj.kode,
                    villageName: dpc ? 'SEMUA' : villageObj.nama,
                  });
                  notify('success', 'Akses pengguna berhasil diperbarui.');
                  setEditUser(null);
                  await loadData();
                } catch (err) {
                  const msg = formatUserFriendlyFirestoreError(err);
                  setEditError(msg);
                  notify('error', msg);
                } finally {
                  setEditBusy(false);
                }
              }}
              className="px-4 py-1.5 rounded-lg bg-[#C81E2B] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {editBusy ? 'Menyimpan...' : 'Simpan'}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          {editError && <ErrorBanner message={editError} />}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-medium mb-1">Nama Lengkap</label>
            <input value={editForm.namaLengkap} onChange={(e) => setEditForm({ ...editForm, namaLengkap: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
          <div>
            <label className="block font-medium mb-1">Peran RBAC</label>
            <select value={editForm.role} onChange={(e) => setEditForm({ ...editForm, role: e.target.value as CoordRole })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]">
              {COORD_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
          {!isDpcWideRole(editForm.role) && (
            <div>
              <label className="block font-medium mb-1">Wilayah DPRt</label>
              <select
                value={editForm.villageCode}
                onChange={(e) => {
                  const v = OFFICIAL_VILLAGES.find((x) => x.kode === e.target.value);
                  setEditForm({ ...editForm, villageCode: e.target.value, villageName: v?.nama || '' });
                }}
                className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]"
              >
                {OFFICIAL_VILLAGES.map((v) => <option key={v.kode} value={v.kode}>DPRt {v.nama}</option>)}
              </select>
            </div>
          )}
          <div>
            <label className="block font-medium mb-1">Status Akun</label>
            <select value={editForm.status} onChange={(e) => setEditForm({ ...editForm, status: e.target.value as CoordActiveStatus })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]">
              <option value="Aktif">Aktif</option>
              <option value="Nonaktif">Nonaktif</option>
            </select>
          </div>
        </div>
        </div>
      </Modal>
    </div>
  );
}
