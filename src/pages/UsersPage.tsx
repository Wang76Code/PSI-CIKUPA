import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Edit3, KeyRound, Plus, Trash2 } from 'lucide-react';
import { OFFICIAL_VILLAGES, ROLES } from '../shared/schema';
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

export function UsersPage({ user, permissions, refreshKey, notify, confirm, onDataChanged }: PageSharedProps) {
  const [items, setItems] = useState<SafeUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<SafeUser | null>(null);
  const [form, setForm] = useState({
    namaLengkap: '',
    username: '',
    password: '',
    role: 'OPERATOR' as UserRole,
    wilayahAkses: 'SEMUA',
    statusAkun: 'Aktif' as 'Aktif' | 'Nonaktif',
  });

  const [resetTarget, setResetTarget] = useState<SafeUser | null>(null);
  const [newPassword, setNewPassword] = useState('');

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

  if (!permissions.canManageUsers) {
    return <ErrorBanner message="Hanya Super Admin yang dapat mengelola akun pengguna." />;
  }

  const openCreate = () => {
    setEditing(null);
    setForm({ namaLengkap: '', username: '', password: '', role: 'OPERATOR', wilayahAkses: 'CIKUPA', statusAkun: 'Aktif' });
    setOpen(true);
  };

  const openEdit = (u: SafeUser) => {
    setEditing(u);
    setForm({
      namaLengkap: u.namaLengkap,
      username: u.username,
      password: '',
      role: u.role,
      wilayahAkses: u.wilayahAkses || 'SEMUA',
      statusAkun: u.statusAkun === 'Nonaktif' ? 'Nonaktif' : 'Aktif',
    });
    setOpen(true);
  };

  const needsVillage = form.role === 'ADMIN DPRt' || form.role === 'OPERATOR' || form.role === 'VIEWER';

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    confirm({
      title: editing ? 'Simpan Perubahan Pengguna?' : 'Buat Akun Pengguna Baru?',
      description: `${editing ? 'Perbarui' : 'Tambahkan'} akun @${form.username} dengan peran ${form.role} (wilayah: ${needsVillage ? form.wilayahAkses : 'SEMUA'}). Kata sandi disimpan dalam bentuk hash aman.`,
      onConfirm: async () => {
        try {
          if (editing) {
            await apiRequest(`/users/${encodeURIComponent(editing.idUser)}`, {
              method: 'PUT',
              body: { namaLengkap: form.namaLengkap, role: form.role, wilayahAkses: needsVillage ? form.wilayahAkses : 'SEMUA', statusAkun: form.statusAkun },
            });
            notify('success', 'Pengguna diperbarui.');
          } else {
            await apiRequest('/users', {
              method: 'POST',
              body: { ...form, wilayahAkses: needsVillage ? form.wilayahAkses : 'SEMUA' },
            });
            notify('success', `Akun @${form.username} berhasil dibuat.`);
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

  const handleReset = (e: FormEvent) => {
    e.preventDefault();
    if (!resetTarget || newPassword.length < 8) return;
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
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal mereset kata sandi.');
        }
      },
    });
  };

  const handleDelete = (u: SafeUser) => {
    confirm({
      title: 'Hapus Akun Pengguna?',
      description: `Hapus akun @${u.username} (${u.namaLengkap}) dari sheet USERS.`,
      confirmLabel: 'Hapus Akun',
      destructive: true,
      onConfirm: async () => {
        try {
          await apiRequest(`/users/${encodeURIComponent(u.idUser)}`, { method: 'DELETE' });
          notify('success', `Akun @${u.username} dihapus.`);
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
        <button type="button" onClick={openCreate} className={btnPrimary}><Plus className="h-4 w-4" /> Tambah Pengguna</button>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}

      <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden">
        {loading ? (
          <TableSkeleton rows={5} cols={6} />
        ) : items.length === 0 ? (
          <EmptyState title="Belum ada pengguna" description="Tambahkan akun staf dari tombol di kanan atas." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-xs font-medium text-[#4B5563] border-b border-[#E4E7EC] dark:border-[#262B35]">
                <tr>
                  <th className="px-4 py-2.5">Nama Lengkap</th>
                  <th className="px-4 py-2.5">Username</th>
                  <th className="px-4 py-2.5">Role</th>
                  <th className="px-4 py-2.5">Wilayah Akses</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Terakhir Login</th>
                  <th className="px-4 py-2.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                {items.map((u) => {
                  const isSelf = u.username.toLowerCase() === user.username.toLowerCase();
                  return (
                    <tr key={u.idUser}>
                      <td className="px-4 py-2.5 font-medium">{u.namaLengkap}{isSelf ? ' (Anda)' : ''}</td>
                      <td className="px-4 py-2.5 font-mono text-xs">{u.username}</td>
                      <td className="px-4 py-2.5 text-xs font-semibold">{u.role}</td>
                      <td className="px-4 py-2.5 text-xs">{u.wilayahAkses}</td>
                      <td className="px-4 py-2.5 text-xs"><StatusText status={u.statusAkun} /></td>
                      <td className="px-4 py-2.5 font-mono text-xs text-[#6B7280]">{u.terakhirLogin || '—'}</td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <button type="button" onClick={() => { setResetTarget(u); setNewPassword(''); }} className="p-1.5 rounded hover:bg-[#E4E7EC]/60 dark:hover:bg-[#262B35]" title="Reset kata sandi">
                          <KeyRound className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" onClick={() => openEdit(u)} className="p-1.5 rounded hover:bg-[#E4E7EC]/60 dark:hover:bg-[#262B35]" title="Edit">
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        {!isSelf && (
                          <button type="button" onClick={() => handleDelete(u)} className="p-1.5 rounded hover:bg-[#FEF2F2] text-[#B91C1C]" title="Hapus">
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
        onClose={() => setOpen(false)}
        maxWidth="max-w-md"
        footer={
          <>
            <button type="button" onClick={() => setOpen(false)} className={btnSecondary}>Batal</button>
            <button type="submit" form="user-form" className={btnPrimary}>Simpan</button>
          </>
        }
      >
        <form id="user-form" onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className={labelClass}>Nama Lengkap *</label>
            <input type="text" required value={form.namaLengkap} onChange={(e) => setForm({ ...form, namaLengkap: e.target.value })} className={inputClass} />
          </div>
          {!editing && (
            <>
              <div>
                <label className={labelClass}>Username *</label>
                <input type="text" required value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="huruf, angka, titik, underscore" className={inputClass} />
              </div>
              <div>
                <label className={labelClass}>Kata Sandi Awal (min. 8 karakter) *</label>
                <input type="password" required minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className={inputClass} />
              </div>
            </>
          )}
          <div>
            <label className={labelClass}>Role *</label>
            <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as UserRole })} className={inputClass}>
              {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
          {needsVillage && (
            <div>
              <label className={labelClass}>Wilayah Akses</label>
              <select value={form.wilayahAkses} onChange={(e) => setForm({ ...form, wilayahAkses: e.target.value })} className={inputClass}>
                {form.role !== 'ADMIN DPRt' && <option value="SEMUA">SEMUA WILAYAH</option>}
                {OFFICIAL_VILLAGES.map((v) => <option key={v.kode} value={v.nama}>{v.nama}</option>)}
              </select>
            </div>
          )}
          <div>
            <label className={labelClass}>Status Akun</label>
            <select value={form.statusAkun} onChange={(e) => setForm({ ...form, statusAkun: e.target.value as 'Aktif' | 'Nonaktif' })} className={inputClass}>
              <option value="Aktif">Aktif</option>
              <option value="Nonaktif">Nonaktif</option>
            </select>
          </div>
        </form>
      </Modal>

      {/* Reset Password Modal */}
      <Modal
        open={Boolean(resetTarget)}
        title={`Reset Kata Sandi · @${resetTarget?.username || ''}`}
        onClose={() => setResetTarget(null)}
        maxWidth="max-w-sm"
        footer={
          <>
            <button type="button" onClick={() => setResetTarget(null)} className={btnSecondary}>Batal</button>
            <button type="submit" form="reset-form" className={btnPrimary}>Reset</button>
          </>
        }
      >
        <form id="reset-form" onSubmit={handleReset} className="space-y-3">
          <div>
            <label className={labelClass}>Kata Sandi Baru (min. 8 karakter) *</label>
            <input type="password" required minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className={inputClass} />
          </div>
        </form>
      </Modal>
    </div>
  );
}
