import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowUpDown, Download, Edit3, Loader2, Plus, Printer, Search, Trash2 } from 'lucide-react';
import type { JabatanRecord } from '../shared/schema';
import { apiRequest } from '../lib/api';
import { exportToPdf } from '../lib/exporters';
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

export function JabatanPage({ permissions, refreshKey, customLogoUrl, notify, confirm, onDataChanged, openPrintPreview }: PageSharedProps) {
  const [items, setItems] = useState<JabatanRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [tingkatFilter, setTingkatFilter] = useState('');
  const [reordering, setReordering] = useState(false);

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<JabatanRecord | null>(null);
  const [tingkat, setTingkat] = useState<'DPC' | 'DPRt'>('DPC');
  const [namaJabatan, setNamaJabatan] = useState('');
  const [urutan, setUrutan] = useState(1);
  const [status, setStatus] = useState<'Aktif' | 'Tidak Aktif'>('Aktif');

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    apiRequest<{ items: JabatanRecord[] }>('/jabatan')
      .then((res) => setItems(res.items))
      .catch((err) => setError(err instanceof Error ? err.message : 'Gagal memuat master jabatan.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const openCreate = () => {
    const defaultTingkat: 'DPC' | 'DPRt' = tingkatFilter === 'DPRt' ? 'DPRt' : 'DPC';
    setEditing(null);
    setTingkat(defaultTingkat);
    setNamaJabatan('');
    setUrutan(items.filter((i) => i.tingkat === defaultTingkat).length + 1);
    setStatus('Aktif');
    setOpen(true);
  };

  const openEdit = (j: JabatanRecord) => {
    setEditing(j);
    setTingkat(j.tingkat);
    setNamaJabatan(j.namaJabatan);
    setUrutan(j.urutan);
    setStatus(j.status === 'Tidak Aktif' ? 'Tidak Aktif' : 'Aktif');
    setOpen(true);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    confirm({
      title: editing ? 'Simpan Perubahan Jabatan?' : 'Tambah Master Jabatan?',
      description: `${editing ? 'Perbarui' : 'Tambahkan'} jabatan "${namaJabatan}" (${tingkat}, urutan ${urutan}, ${status}) pada sheet JABATAN.`,
      onConfirm: async () => {
        try {
          if (editing) {
            await apiRequest(`/jabatan/${encodeURIComponent(editing.idJabatan)}`, {
              method: 'PUT',
              body: { tingkat, namaJabatan, urutan, status },
            });
            notify('success', 'Jabatan berhasil diperbarui.');
          } else {
            await apiRequest('/jabatan', {
              method: 'POST',
              body: { tingkat, namaJabatan, urutan, status },
            });
            notify('success', 'Jabatan baru berhasil ditambahkan.');
          }
          setOpen(false);
          onDataChanged();
          load();
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal menyimpan jabatan.');
        }
      },
    });
  };

  const handleDelete = (j: JabatanRecord) => {
    confirm({
      title: 'Hapus Master Jabatan?',
      description: `Hapus jabatan "${j.namaJabatan}" (${j.tingkat}). Penghapusan ditolak otomatis jika masih digunakan oleh pengurus atau anggota.`,
      confirmLabel: 'Hapus',
      destructive: true,
      onConfirm: async () => {
        try {
          await apiRequest(`/jabatan/${encodeURIComponent(j.idJabatan)}`, { method: 'DELETE' });
          notify('success', 'Jabatan berhasil dihapus.');
          onDataChanged();
          load();
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal menghapus jabatan.');
        }
      },
    });
  };
  const handleReorderHierarchy = () => {
    confirm({
      title: 'Rapikan Nomor Urutan Jabatan?',
      description:
        'Menomori ulang kolom URUTAN pada sheet JABATAN secara otomatis (1, 2, 3, ...) untuk masing-masing tingkat DPC dan DPRt dari Ketua ke bawah. Nama jabatan dan sel rumus tidak akan diubah.',
      confirmLabel: 'Rapikan Urutan',
      onConfirm: async () => {
        setReordering(true);
        try {
          const res = await apiRequest<{ updatedCount: number; skippedFormulaCount?: number; items: JabatanRecord[] }>(
            '/jabatan/reorder-hierarchy',
            { method: 'POST' },
          );
          setItems(res.items);
          if (res.updatedCount === 0) {
            notify('success', 'Nomor urutan pada sheet JABATAN sudah rapi dari Ketua ke bawah.');
          } else {
            notify(
              'success',
              `${res.updatedCount} nomor urutan jabatan diperbarui dari Ketua ke bawah${res.skippedFormulaCount ? ` (${res.skippedFormulaCount} sel rumus dilewati)` : ''}.`,
            );
            onDataChanged();
          }
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal merapikan urutan jabatan.');
        } finally {
          setReordering(false);
        }
      },
    });
  };
  const filtered = items.filter((j) => {
    if (tingkatFilter && j.tingkat !== tingkatFilter) return false;
    if (q && !j.namaJabatan.toLowerCase().includes(q.toLowerCase()) && !j.idJabatan.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  });

  const buildTableSpec = () => ({
    kind: 'table' as const,
    filename: `master-jabatan-psi-cikupa-${new Date().toISOString().slice(0, 10)}.pdf`,
    title: 'Daftar Master Jabatan Organisasi',
    subtitle: `${filtered.length} jabatan${tingkatFilter ? ` · Tingkat ${tingkatFilter}` : ''}`,
    columns: ['No', 'Urutan', 'ID Jabatan', 'Tingkat', 'Nama Jabatan', 'Status'],
    rows: filtered.map((j, i) => [i + 1, j.urutan, j.idJabatan, j.tingkat, j.namaJabatan, j.status]),
    orientation: 'portrait' as const,
    showSignature: true,
    logSource: 'JABATAN',
  });

  const handleDownloadPdf = async () => {
    try {
      const spec = buildTableSpec();
      await exportToPdf({ ...spec, customLogoUrl });
      apiRequest('/logs/export', { method: 'POST', body: { sumber: 'JABATAN', format: 'pdf', detail: `${filtered.length} jabatan` } }).catch(() => {});
      notify('success', 'Master jabatan PDF berhasil diunduh.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal membuat file PDF jabatan.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 no-print">
        <div>
          <h1 className="font-display text-2xl font-bold">Master Jabatan</h1>
          <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">
            Referensi resmi jabatan DPC & DPRt dari sheet JABATAN ({items.length} terdaftar · urut Ketua ke bawah)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={handleDownloadPdf} className={btnSecondary}>
            <Download className="h-4 w-4" /> PDF
          </button>
          <button type="button" onClick={() => openPrintPreview(buildTableSpec())} className={btnSecondary}>
            <Printer className="h-4 w-4" /> Cetak A4
          </button>
          {permissions.canManageJabatan && items.length > 0 && (
            <button type="button" onClick={handleReorderHierarchy} disabled={reordering} className={btnSecondary}>
              {reordering ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUpDown className="h-4 w-4" />}
              Rapikan Urutan
            </button>
          )}
          {permissions.canManageJabatan && (
            <button type="button" onClick={openCreate} className={btnPrimary}>
              <Plus className="h-4 w-4" /> Tambah Jabatan
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="h-4 w-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari nama atau ID jabatan..." className={`${inputClass} pl-9`} />
        </div>
        <select value={tingkatFilter} onChange={(e) => setTingkatFilter(e.target.value)} aria-label="Filter tingkat" className="px-3 py-2 text-sm rounded-lg border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#1C2028]">
          <option value="">Semua Tingkat</option>
          <option value="DPC">DPC</option>
          <option value="DPRt">DPRt</option>
        </select>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}

      <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden">
        {loading ? (
          <TableSkeleton rows={6} cols={5} />
        ) : filtered.length === 0 ? (
          <EmptyState title="Belum ada master jabatan" description="Tambahkan daftar jabatan DPC dan DPRt agar konsisten saat menetapkan pengurus." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-xs font-medium text-[#4B5563] border-b border-[#E4E7EC] dark:border-[#262B35]">
                <tr>
                  <th className="px-4 py-2.5 w-20 text-right">Urutan</th>
                  <th className="px-4 py-2.5">ID_JABATAN</th>
                  <th className="px-4 py-2.5">Tingkat</th>
                  <th className="px-4 py-2.5">Nama Jabatan</th>
                  <th className="px-4 py-2.5">Status</th>
                  {permissions.canManageJabatan && <th className="px-4 py-2.5 text-right">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                {filtered.map((j) => (
                  <tr key={j.idJabatan} className="hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028]">
                    <td className="px-4 py-2.5 text-right font-mono text-xs">{j.urutan}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-[#6B7280]">{j.idJabatan}</td>
                    <td className="px-4 py-2.5 font-medium text-xs">{j.tingkat}</td>
                    <td className="px-4 py-2.5 font-medium">{j.namaJabatan}</td>
                    <td className="px-4 py-2.5 text-xs"><StatusText status={j.status} /></td>
                    {permissions.canManageJabatan && (
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <button type="button" onClick={() => openEdit(j)} className="p-1.5 rounded hover:bg-[#E4E7EC]/60 dark:hover:bg-[#262B35]" title="Edit" aria-label={`Edit ${j.namaJabatan}`}>
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" onClick={() => handleDelete(j)} className="p-1.5 rounded hover:bg-[#FEF2F2] dark:hover:bg-[#2F1518] text-[#B91C1C]" title="Hapus" aria-label={`Hapus ${j.namaJabatan}`}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal
        open={open}
        title={editing ? 'Edit Jabatan' : 'Tambah Jabatan Baru'}
        onClose={() => setOpen(false)}
        maxWidth="max-w-md"
        footer={
          <>
            <button type="button" onClick={() => setOpen(false)} className={btnSecondary}>Batal</button>
            <button type="submit" form="jabatan-form" className={btnPrimary}>Simpan</button>
          </>
        }
      >
        <form id="jabatan-form" onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className={labelClass}>Tingkat *</label>
            <select
              value={tingkat}
              onChange={(e) => {
                const next = e.target.value as 'DPC' | 'DPRt';
                setTingkat(next);
                if (!editing) {
                  setUrutan(items.filter((i) => i.tingkat === next).length + 1);
                }
              }}
              className={inputClass}
            >
              <option value="DPC">DPC</option>
              <option value="DPRt">DPRt</option>
            </select>
          </div>
          <div>
            <label className={labelClass}>Nama Jabatan *</label>
            <input type="text" required value={namaJabatan} onChange={(e) => setNamaJabatan(e.target.value)} placeholder="Contoh: Ketua, Sekretaris, Bendahara" className={inputClass} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Urutan Hierarki</label>
              <input type="number" min={1} max={999} required value={urutan} onChange={(e) => setUrutan(Number(e.target.value))} className={`${inputClass} font-mono`} />
            </div>
            <div>
              <label className={labelClass}>Status</label>
              <select value={status} onChange={(e) => setStatus(e.target.value as 'Aktif' | 'Tidak Aktif')} className={inputClass}>
                <option value="Aktif">Aktif</option>
                <option value="Tidak Aktif">Tidak Aktif</option>
              </select>
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
