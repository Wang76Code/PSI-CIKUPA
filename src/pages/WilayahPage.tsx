import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Download, Edit3, Eye, Plus, Printer, Trash2 } from 'lucide-react';
import type { AnggotaRecord, PengurusRecord, WilayahRecord } from '../shared/schema';
import { apiRequest } from '../lib/api';
import { exportToExcel, exportToPdf } from '../lib/exporters';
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

export function WilayahPage({ permissions, refreshKey, customLogoUrl, notify, confirm, onDataChanged, openPrintPreview }: PageSharedProps) {
  const [items, setItems] = useState<WilayahRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<WilayahRecord | null>(null);
  const [form, setForm] = useState({ kodeDesa: '', desaKelurahan: '', kecamatan: 'CIKUPA', kabupaten: 'KABUPATEN TANGERANG', status: 'Aktif', keterangan: '' });

  const [detailDesa, setDetailDesa] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailData, setDetailData] = useState<{ anggota: AnggotaRecord[]; dprt: PengurusRecord[] } | null>(null);
  const [detailTab, setDetailTab] = useState<'anggota' | 'dprt'>('anggota');

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    apiRequest<{ items: WilayahRecord[] }>('/wilayah')
      .then((res) => setItems(res.items))
      .catch((err) => setError(err instanceof Error ? err.message : 'Gagal memuat data wilayah.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const openDetail = (nama: string) => {
    setDetailDesa(nama);
    setDetailTab('anggota');
    setDetailLoading(true);
    apiRequest<{ anggota: AnggotaRecord[]; dprt: PengurusRecord[] }>(`/wilayah/${encodeURIComponent(nama)}/detail`)
      .then((res) => setDetailData(res))
      .catch((err) => notify('error', err instanceof Error ? err.message : 'Gagal memuat detail wilayah.'))
      .finally(() => setDetailLoading(false));
  };

  const openCreate = () => {
    setEditing(null);
    setForm({ kodeDesa: '', desaKelurahan: '', kecamatan: 'CIKUPA', kabupaten: 'KABUPATEN TANGERANG', status: 'Aktif', keterangan: '' });
    setOpen(true);
  };

  const openEdit = (w: WilayahRecord) => {
    setEditing(w);
    setForm({ kodeDesa: w.kodeDesa, desaKelurahan: w.desaKelurahan, kecamatan: w.kecamatan, kabupaten: w.kabupaten, status: w.status || 'Aktif', keterangan: w.keterangan || '' });
    setOpen(true);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    confirm({
      title: editing ? 'Simpan Perubahan Wilayah?' : 'Tambah Wilayah Baru?',
      description: `${editing ? 'Perbarui' : 'Tambahkan'} ${form.desaKelurahan.toUpperCase()} (${form.kodeDesa.toUpperCase()}) pada sheet DESA_KELURAHAN.`,
      onConfirm: async () => {
        try {
          if (editing) {
            await apiRequest(`/wilayah/${encodeURIComponent(editing.kodeDesa)}`, { method: 'PUT', body: form });
            notify('success', 'Data wilayah diperbarui.');
          } else {
            await apiRequest('/wilayah', { method: 'POST', body: form });
            notify('success', 'Wilayah baru ditambahkan.');
          }
          setOpen(false);
          onDataChanged();
          load();
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal menyimpan wilayah.');
        }
      },
    });
  };

  const handleDelete = (w: WilayahRecord) => {
    confirm({
      title: 'Hapus Data Wilayah?',
      description: `Hapus ${w.desaKelurahan} dari DESA_KELURAHAN. Penghapusan ditolak otomatis jika masih terdapat anggota, pengurus DPRt, atau pengguna pada wilayah ini.`,
      confirmLabel: 'Hapus',
      destructive: true,
      onConfirm: async () => {
        try {
          await apiRequest(`/wilayah/${encodeURIComponent(w.kodeDesa)}`, { method: 'DELETE' });
          notify('success', 'Wilayah dihapus.');
          onDataChanged();
          load();
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal menghapus wilayah.');
        }
      },
    });
  };

  const buildWilayahTable = () => {
    const columns = ['No', 'Kode', 'Desa / Kelurahan', 'Total', 'Aktif', 'Belum Verifikasi', 'Tidak Aktif', 'L', '% L', 'P', '% P', 'DPRt'];
    const rows = items.map((w, i) => {
      const lCount = w.lakiLaki ?? 0;
      const pCount = w.perempuan ?? 0;
      const gTotal = lCount + pCount;
      const lPct = gTotal > 0 ? `${((lCount / gTotal) * 100).toFixed(1)}%` : '0.0%';
      const pPct = gTotal > 0 ? `${((pCount / gTotal) * 100).toFixed(1)}%` : '0.0%';
      return [
        i + 1, w.kodeDesa, w.desaKelurahan, w.totalAnggota ?? 0, w.aktif ?? 0,
        w.belumVerifikasi ?? 0, w.tidakAktif ?? 0, lCount, lPct, pCount, pPct, w.jumlahDprt ?? 0,
      ];
    });
    return {
      columns,
      rows,
      title: 'Rekapitulasi Wilayah PSI Kecamatan Cikupa',
      fname: `data-wilayah-cikupa-${new Date().toISOString().slice(0, 10)}`,
    };
  };

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    try {
      const { columns, rows, title, fname } = buildWilayahTable();
      if (format === 'xlsx') {
        await exportToExcel({ filename: fname, sheetName: 'DESA_KELURAHAN', title, columns, rows });
      } else {
        await exportToPdf({ filename: fname, title, subtitle: `${items.length} desa / kelurahan`, columns, rows, customLogoUrl, showSignature: true });
      }
      apiRequest('/logs/export', { method: 'POST', body: { sumber: 'DESA_KELURAHAN', format, detail: `${rows.length} wilayah` } }).catch(() => {});
      notify('success', `Rekap wilayah berhasil diunduh (${format.toUpperCase()}).`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal mengekspor data wilayah.');
    }
  };

  const handlePrint = () => {
    const { columns, rows, title, fname } = buildWilayahTable();
    openPrintPreview({
      kind: 'table',
      filename: `${fname}.pdf`,
      title,
      subtitle: `${items.length} desa / kelurahan`,
      columns,
      rows,
      showSignature: true,
      logSource: 'DESA_KELURAHAN',
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 no-print">
        <div>
          <h1 className="font-display text-2xl font-bold">Data Wilayah</h1>
          <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">
            {items.length} desa / kelurahan di Kecamatan Cikupa, Kabupaten Tangerang
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => handleExport('xlsx')} className={btnSecondary}><Download className="h-4 w-4" /> Excel</button>
          <button type="button" onClick={() => handleExport('pdf')} className={btnSecondary}><Download className="h-4 w-4" /> PDF</button>
          <button type="button" onClick={handlePrint} className={btnSecondary}><Printer className="h-4 w-4" /> Cetak A4</button>
          {permissions.canManageWilayah && (
            <button type="button" onClick={openCreate} className={btnPrimary}><Plus className="h-4 w-4" /> Tambah Wilayah</button>
          )}
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}

      <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden print-area">
        {loading ? (
          <TableSkeleton rows={8} cols={9} />
        ) : items.length === 0 ? (
          <EmptyState title="Belum ada data wilayah" description="Tambahkan desa/kelurahan pada sheet DESA_KELURAHAN." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-xs font-medium text-[#4B5563] border-b border-[#E4E7EC] dark:border-[#262B35]">
                <tr>
                  <th className="px-4 py-2.5 w-12 text-right">No</th>
                  <th className="px-4 py-2.5">Kode</th>
                  <th className="px-4 py-2.5">Desa / Kelurahan</th>
                  <th className="px-4 py-2.5 text-right">Total</th>
                  <th className="px-4 py-2.5 text-right">Aktif</th>
                  <th className="px-4 py-2.5 text-right">Belum Verif.</th>
                  <th className="px-4 py-2.5 text-right">Tidak Aktif</th>
                  <th className="px-4 py-2.5 text-right">L / P</th>
                  <th className="px-4 py-2.5 text-right">DPRt</th>
                  <th className="px-4 py-2.5 text-right no-print">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                {items.map((w, i) => (
                  <tr key={w.kodeDesa + w.desaKelurahan} className="hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028]">
                    <td className="px-4 py-2.5 text-right font-mono text-xs text-[#6B7280]">{i + 1}</td>
                    <td className="px-4 py-2.5 font-mono text-xs">{w.kodeDesa}</td>
                    <td className="px-4 py-2.5 font-medium whitespace-nowrap">{w.desaKelurahan}</td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold">{w.totalAnggota ?? 0}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-[#15803D] dark:text-[#4ADE80]">{w.aktif ?? 0}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-[#B45309] dark:text-[#FBBF24]">{w.belumVerifikasi ?? 0}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-[#B91C1C] dark:text-[#F87171]">{w.tidakAktif ?? 0}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs whitespace-nowrap">
                      {(() => {
                        const lCount = w.lakiLaki ?? 0;
                        const pCount = w.perempuan ?? 0;
                        const gTotal = lCount + pCount;
                        const lPct = gTotal > 0 ? ((lCount / gTotal) * 100).toFixed(1) : '0.0';
                        const pPct = gTotal > 0 ? ((pCount / gTotal) * 100).toFixed(1) : '0.0';
                        return (
                          <div className="leading-tight">
                            <div>{lCount} / {pCount}</div>
                            <div className="text-[10px] text-[#6B7280] dark:text-[#9CA3AF]">{lPct}% / {pPct}%</div>
                          </div>
                        );
                      })()}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono">{w.jumlahDprt ?? 0}</td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap no-print">
                      <button type="button" onClick={() => openDetail(w.desaKelurahan)} className="p-1.5 rounded hover:bg-[#E4E7EC]/60 dark:hover:bg-[#262B35]" title="Lihat anggota & DPRt">
                        <Eye className="h-3.5 w-3.5" />
                      </button>
                      {permissions.canManageWilayah && (
                        <>
                          <button type="button" onClick={() => openEdit(w)} className="p-1.5 rounded hover:bg-[#E4E7EC]/60 dark:hover:bg-[#262B35]" title="Edit">
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button type="button" onClick={() => handleDelete(w)} className="p-1.5 rounded hover:bg-[#FEF2F2] dark:hover:bg-[#2F1518] text-[#B91C1C]" title="Hapus">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add/Edit Modal */}
      <Modal
        open={open}
        title={editing ? 'Edit Wilayah' : 'Tambah Wilayah'}
        onClose={() => setOpen(false)}
        maxWidth="max-w-md"
        footer={
          <>
            <button type="button" onClick={() => setOpen(false)} className={btnSecondary}>Batal</button>
            <button type="submit" form="wilayah-form" className={btnPrimary}>Simpan</button>
          </>
        }
      >
        <form id="wilayah-form" onSubmit={handleSubmit} className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className={labelClass}>Kode *</label>
              <input type="text" required maxLength={10} value={form.kodeDesa} onChange={(e) => setForm({ ...form, kodeDesa: e.target.value.toUpperCase() })} placeholder="CKP" className={`${inputClass} font-mono`} />
            </div>
            <div className="col-span-2">
              <label className={labelClass}>Nama Desa / Kelurahan *</label>
              <input type="text" required value={form.desaKelurahan} onChange={(e) => setForm({ ...form, desaKelurahan: e.target.value.toUpperCase() })} className={inputClass} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Kecamatan</label>
              <input type="text" value={form.kecamatan} onChange={(e) => setForm({ ...form, kecamatan: e.target.value })} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>Kabupaten</label>
              <input type="text" value={form.kabupaten} onChange={(e) => setForm({ ...form, kabupaten: e.target.value })} className={inputClass} />
            </div>
          </div>
          <div>
            <label className={labelClass}>Keterangan</label>
            <input type="text" value={form.keterangan} onChange={(e) => setForm({ ...form, keterangan: e.target.value })} className={inputClass} />
          </div>
        </form>
      </Modal>

      {/* Detail Modal */}
      <Modal
        open={Boolean(detailDesa)}
        title={`Detail Wilayah · ${detailDesa || ''}`}
        onClose={() => setDetailDesa(null)}
        maxWidth="max-w-3xl"
      >
        {detailLoading ? (
          <TableSkeleton rows={5} cols={4} />
        ) : detailData && (
          <div className="space-y-4">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#F2F4F7] dark:bg-[#1C2028] w-fit">
              <button type="button" onClick={() => setDetailTab('anggota')} className={`px-3 py-1.5 text-xs font-medium rounded-md ${detailTab === 'anggota' ? 'bg-white dark:bg-[#14171C] shadow-sm' : 'text-[#6B7280]'}`}>
                Anggota ({detailData.anggota.length})
              </button>
              <button type="button" onClick={() => setDetailTab('dprt')} className={`px-3 py-1.5 text-xs font-medium rounded-md ${detailTab === 'dprt' ? 'bg-white dark:bg-[#14171C] shadow-sm' : 'text-[#6B7280]'}`}>
                Pengurus DPRt ({detailData.dprt.length})
              </button>
            </div>
            {detailTab === 'anggota' ? (
              detailData.anggota.length === 0 ? (
                <EmptyState title="Belum ada anggota" description="Belum ada kader terdaftar pada wilayah ini di sheet ANGGOTA." />
              ) : (
                <table className="w-full text-xs text-left">
                  <thead className="border-b border-[#E4E7EC] dark:border-[#262B35] text-[#6B7280]">
                    <tr>
                      <th className="py-2 pr-3">ID</th>
                      <th className="py-2 pr-3">Nama</th>
                      <th className="py-2 pr-3">L/P</th>
                      <th className="py-2 pr-3">No. HP</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                    {detailData.anggota.map((a) => (
                      <tr key={a.idAnggota}>
                        <td className="py-2 pr-3 font-mono text-[#6B7280]">{a.idAnggota}</td>
                        <td className="py-2 pr-3 font-medium">{a.namaLengkap}</td>
                        <td className="py-2 pr-3">{a.jenisKelamin === 'Laki-laki' ? 'L' : a.jenisKelamin === 'Perempuan' ? 'P' : '—'}</td>
                        <td className="py-2 pr-3 font-mono">{a.noTelepon || '—'}</td>
                        <td className="py-2"><StatusText status={a.statusKeanggotaan} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            ) : detailData.dprt.length === 0 ? (
              <EmptyState title="Belum ada pengurus DPRt" description="Belum ada pengurus DPRt yang ditetapkan untuk desa ini." />
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="border-b border-[#E4E7EC] dark:border-[#262B35] text-[#6B7280]">
                  <tr>
                    <th className="py-2 pr-3">Jabatan</th>
                    <th className="py-2 pr-3">Nama</th>
                    <th className="py-2 pr-3">No. HP</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                  {detailData.dprt.map((p) => (
                    <tr key={p.idAnggota + p.jabatan}>
                      <td className="py-2 pr-3 font-semibold">{p.jabatan}</td>
                      <td className="py-2 pr-3">{p.namaLengkap}</td>
                      <td className="py-2 pr-3 font-mono">{p.noTelepon || '—'}</td>
                      <td className="py-2"><StatusText status={p.statusPengurus} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
