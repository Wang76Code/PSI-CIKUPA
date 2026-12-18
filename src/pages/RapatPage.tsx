import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ClipboardCheck, Download, Edit3, Eye, Plus, Printer, Search, Trash2 } from 'lucide-react';
import { JENIS_RAPAT, OFFICIAL_VILLAGES, STATUS_RAPAT, formatIndonesianDate } from '../shared/schema';
import type { RapatRecord } from '../shared/schema';
import { apiRequest } from '../lib/api';
import { downloadPrintDocumentPdf, exportToPdf } from '../lib/exporters';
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

const emptyRapat = (desa = 'SEMUA') => ({
  judulRapat: '',
  jenisRapat: 'Rapat Harian',
  tanggal: new Date().toISOString().slice(0, 10),
  waktu: '19:30',
  tempat: '',
  tingkat: desa === 'SEMUA' ? 'DPC' : 'DPRt',
  desaKelurahan: desa,
  agenda: '',
  penanggungJawab: '',
  hasilRapat: '',
  notulen: '',
  statusRapat: 'Terjadwal',
});

export function RapatPage({
  permissions,
  refreshKey,
  customLogoUrl,
  notify,
  confirm,
  onDataChanged,
  openPrintPreview,
  onOpenAbsensi,
}: PageSharedProps & { onOpenAbsensi: (idRapat: string) => void }) {
  const [items, setItems] = useState<RapatRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<RapatRecord | null>(null);
  const [form, setForm] = useState(emptyRapat(permissions.allowedVillage || 'SEMUA'));
  const [viewing, setViewing] = useState<RapatRecord | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    apiRequest<{ items: RapatRecord[] }>('/rapat', { query: { q, status: statusFilter, dateFrom, dateTo } })
      .then((res) => setItems(res.items))
      .catch((err) => setError(err instanceof Error ? err.message : 'Gagal memuat data rapat.'))
      .finally(() => setLoading(false));
  }, [q, statusFilter, dateFrom, dateTo]);

  useEffect(() => {
    const t = setTimeout(load, 180);
    return () => clearTimeout(t);
  }, [load, refreshKey]);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyRapat(permissions.allowedVillage || 'SEMUA'));
    setOpen(true);
  };

  const openEdit = (r: RapatRecord) => {
    setEditing(r);
    setForm({
      judulRapat: r.judulRapat,
      jenisRapat: r.jenisRapat,
      tanggal: r.tanggal,
      waktu: r.waktu,
      tempat: r.tempat,
      tingkat: r.tingkat,
      desaKelurahan: r.desaKelurahan || 'SEMUA',
      agenda: r.agenda,
      penanggungJawab: r.penanggungJawab,
      hasilRapat: r.hasilRapat,
      notulen: r.notulen,
      statusRapat: r.statusRapat,
    });
    setOpen(true);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    confirm({
      title: editing ? 'Simpan Perubahan Rapat?' : 'Tambah Jadwal Rapat?',
      description: `${editing ? 'Perbarui' : 'Tambahkan'} "${form.judulRapat}" (${form.tanggal}) ke sheet RAPAT.`,
      onConfirm: async () => {
        try {
          if (editing) {
            await apiRequest(`/rapat/${encodeURIComponent(editing.idRapat)}`, { method: 'PUT', body: form });
            notify('success', 'Data rapat diperbarui.');
          } else {
            await apiRequest('/rapat', { method: 'POST', body: form });
            notify('success', 'Jadwal rapat ditambahkan.');
          }
          setOpen(false);
          onDataChanged();
          load();
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal menyimpan rapat.');
        }
      },
    });
  };

  const handleDelete = (r: RapatRecord) => {
    confirm({
      title: 'Hapus Data Rapat?',
      description: `Hapus "${r.judulRapat}" (${r.tanggal}) dari sheet RAPAT.`,
      confirmLabel: 'Hapus',
      destructive: true,
      onConfirm: async () => {
        try {
          await apiRequest(`/rapat/${encodeURIComponent(r.idRapat)}`, { method: 'DELETE' });
          notify('success', 'Rapat dihapus.');
          onDataChanged();
          load();
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal menghapus rapat.');
        }
      },
    });
  };

  const buildListSpec = () => {
    const dateStr = new Date().toISOString().slice(0, 10);
    const subtitleParts = [
      `${items.length} agenda rapat`,
      statusFilter ? `Status: ${statusFilter}` : '',
      dateFrom || dateTo ? `Periode: ${dateFrom || '…'} s/d ${dateTo || '…'}` : '',
    ].filter(Boolean);
    return {
      kind: 'table' as const,
      filename: `daftar-rapat-psi-cikupa-${dateStr}.pdf`,
      title: 'Daftar Rapat & Kegiatan Organisasi',
      subtitle: subtitleParts.join(' · '),
      columns: ['No', 'Tanggal', 'Judul Rapat', 'Jenis', 'Tingkat / Wilayah', 'Tempat', 'Penanggung Jawab', 'Status'],
      rows: items.map((r, i) => [
        i + 1,
        `${formatIndonesianDate(r.tanggal)}${r.waktu ? ` · ${r.waktu}` : ''}`,
        r.judulRapat,
        r.jenisRapat,
        `${r.tingkat}${r.desaKelurahan && r.desaKelurahan !== 'SEMUA' ? ` · ${r.desaKelurahan}` : ''}`,
        r.tempat || '—',
        r.penanggungJawab || '—',
        r.statusRapat,
      ]),
      orientation: 'landscape' as const,
      showSignature: true,
      logSource: 'RAPAT',
    };
  };

  const handleDownloadListPdf = async () => {
    try {
      const spec = buildListSpec();
      await exportToPdf({ ...spec, customLogoUrl });
      apiRequest('/logs/export', { method: 'POST', body: { sumber: 'RAPAT', format: 'pdf', detail: `${items.length} agenda` } }).catch(() => {});
      notify('success', 'Daftar rapat PDF berhasil diunduh.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal membuat file PDF rapat.');
    }
  };

  const handleDownloadNotulenPdf = async (r: RapatRecord) => {
    try {
      await downloadPrintDocumentPdf({ kind: 'rapat-notulen', filename: `notulen-${r.idRapat}.pdf`, rapat: r }, customLogoUrl);
      apiRequest('/logs/export', { method: 'POST', body: { sumber: 'RAPAT', format: 'pdf', detail: `Notulen ${r.idRapat}` } }).catch(() => {});
      notify('success', 'Notulen rapat PDF berhasil diunduh.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal membuat file PDF notulen.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 no-print">
        <div>
          <h1 className="font-display text-2xl font-bold">Rapat & Kegiatan</h1>
          <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">{items.length} agenda tercatat di sheet RAPAT</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={handleDownloadListPdf} className={btnSecondary}><Download className="h-4 w-4" /> PDF</button>
          <button type="button" onClick={() => openPrintPreview(buildListSpec())} className={btnSecondary}><Printer className="h-4 w-4" /> Cetak A4</button>
          {permissions.canManageRapat && (
            <button type="button" onClick={openCreate} className={btnPrimary}><Plus className="h-4 w-4" /> Tambah Rapat</button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="h-4 w-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari judul, tempat, agenda..." className={`${inputClass} pl-9`} />
        </div>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter status" className="px-3 py-2 text-sm rounded-lg border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#1C2028]">
          <option value="">Semua Status</option>
          {STATUS_RAPAT.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} aria-label="Dari tanggal" className="px-2.5 py-2 text-xs rounded-lg border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#1C2028]" />
        <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} aria-label="Sampai tanggal" className="px-2.5 py-2 text-xs rounded-lg border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#1C2028]" />
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}

      <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden">
        {loading ? (
          <TableSkeleton rows={6} cols={6} />
        ) : items.length === 0 ? (
          <EmptyState title="Belum ada jadwal rapat" description="Catat agenda rapat pleno, koordinasi DPRt, atau kegiatan kader." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-xs font-medium text-[#4B5563] border-b border-[#E4E7EC] dark:border-[#262B35]">
                <tr>
                  <th className="px-4 py-2.5">Tanggal</th>
                  <th className="px-4 py-2.5">Judul Rapat</th>
                  <th className="px-4 py-2.5">Jenis</th>
                  <th className="px-4 py-2.5">Tingkat / Wilayah</th>
                  <th className="px-4 py-2.5">Tempat</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                {items.map((r) => (
                  <tr key={r.idRapat} className="hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028]">
                    <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap">
                      {formatIndonesianDate(r.tanggal)}{r.waktu ? ` · ${r.waktu}` : ''}
                    </td>
                    <td className="px-4 py-2.5 font-medium">{r.judulRapat}</td>
                    <td className="px-4 py-2.5 text-xs whitespace-nowrap">{r.jenisRapat}</td>
                    <td className="px-4 py-2.5 text-xs whitespace-nowrap">{r.tingkat}{r.desaKelurahan && r.desaKelurahan !== 'SEMUA' ? ` · ${r.desaKelurahan}` : ''}</td>
                    <td className="px-4 py-2.5 text-xs max-w-[160px] truncate">{r.tempat || '—'}</td>
                    <td className="px-4 py-2.5 text-xs"><StatusText status={r.statusRapat} /></td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <button type="button" onClick={() => onOpenAbsensi(r.idRapat)} className="p-1.5 rounded hover:bg-[#E4E7EC]/60 dark:hover:bg-[#262B35]" title="Isi / lihat absensi">
                        <ClipboardCheck className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" onClick={() => setViewing(r)} className="p-1.5 rounded hover:bg-[#E4E7EC]/60 dark:hover:bg-[#262B35]" title="Detail & Notulen">
                        <Eye className="h-3.5 w-3.5" />
                      </button>
                      {permissions.canManageRapat && (
                        <button type="button" onClick={() => openEdit(r)} className="p-1.5 rounded hover:bg-[#E4E7EC]/60 dark:hover:bg-[#262B35]" title="Edit">
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {permissions.canDeleteRapat && (
                        <button type="button" onClick={() => handleDelete(r)} className="p-1.5 rounded hover:bg-[#FEF2F2] text-[#B91C1C]" title="Hapus">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Form Modal */}
      <Modal
        open={open}
        title={editing ? 'Edit Rapat' : 'Tambah Rapat / Kegiatan'}
        onClose={() => setOpen(false)}
        maxWidth="max-w-2xl"
        footer={
          <>
            <button type="button" onClick={() => setOpen(false)} className={btnSecondary}>Batal</button>
            <button type="submit" form="rapat-form" className={btnPrimary}>Simpan</button>
          </>
        }
      >
        <form id="rapat-form" onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className={labelClass}>Judul Rapat / Kegiatan *</label>
            <input type="text" required value={form.judulRapat} onChange={(e) => setForm({ ...form, judulRapat: e.target.value })} className={inputClass} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className={labelClass}>Jenis</label>
              <select value={form.jenisRapat} onChange={(e) => setForm({ ...form, jenisRapat: e.target.value })} className={inputClass}>
                {JENIS_RAPAT.map((j) => <option key={j} value={j}>{j}</option>)}
              </select>
            </div>
            <div>
              <label className={labelClass}>Tanggal *</label>
              <input type="date" required value={form.tanggal} onChange={(e) => setForm({ ...form, tanggal: e.target.value })} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>Waktu</label>
              <input type="time" value={form.waktu} onChange={(e) => setForm({ ...form, waktu: e.target.value })} className={inputClass} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className={labelClass}>Tingkat</label>
              <select disabled={!permissions.isAllRegions} value={form.tingkat} onChange={(e) => setForm({ ...form, tingkat: e.target.value })} className={inputClass}>
                <option value="DPC">DPC</option>
                <option value="DPRt">DPRt</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Wilayah</label>
              <select disabled={!permissions.isAllRegions} value={form.desaKelurahan} onChange={(e) => setForm({ ...form, desaKelurahan: e.target.value })} className={inputClass}>
                <option value="SEMUA">Seluruh Kecamatan</option>
                {OFFICIAL_VILLAGES.map((v) => <option key={v.kode} value={v.nama}>{v.nama}</option>)}
              </select>
            </div>
            <div>
              <label className={labelClass}>Status</label>
              <select value={form.statusRapat} onChange={(e) => setForm({ ...form, statusRapat: e.target.value })} className={inputClass}>
                {STATUS_RAPAT.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Tempat</label>
              <input type="text" value={form.tempat} onChange={(e) => setForm({ ...form, tempat: e.target.value })} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>Penanggung Jawab</label>
              <input type="text" value={form.penanggungJawab} onChange={(e) => setForm({ ...form, penanggungJawab: e.target.value })} className={inputClass} />
            </div>
          </div>
          <div>
            <label className={labelClass}>Agenda Rapat</label>
            <textarea rows={2} value={form.agenda} onChange={(e) => setForm({ ...form, agenda: e.target.value })} className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>Hasil / Keputusan Rapat</label>
            <textarea rows={2} value={form.hasilRapat} onChange={(e) => setForm({ ...form, hasilRapat: e.target.value })} className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>Notulen</label>
            <textarea rows={4} value={form.notulen} onChange={(e) => setForm({ ...form, notulen: e.target.value })} className={inputClass} />
          </div>
        </form>
      </Modal>

      {/* View Detail Modal */}
      <Modal
        open={Boolean(viewing)}
        title={viewing?.judulRapat || 'Detail Rapat'}
        subtitle={viewing ? `${viewing.idRapat} · ${formatIndonesianDate(viewing.tanggal)} ${viewing.waktu || ''}` : undefined}
        onClose={() => setViewing(null)}
        maxWidth="max-w-2xl"
        footer={viewing && (
          <>
            <button type="button" onClick={() => { const id = viewing.idRapat; setViewing(null); onOpenAbsensi(id); }} className={btnSecondary}>
              <ClipboardCheck className="h-4 w-4" /> Buka Absensi
            </button>
            <button type="button" onClick={() => handleDownloadNotulenPdf(viewing)} className={btnSecondary}>
              <Download className="h-4 w-4" /> PDF Notulen
            </button>
            <button
              type="button"
              onClick={() => openPrintPreview({ kind: 'rapat-notulen', filename: `notulen-${viewing.idRapat}.pdf`, rapat: viewing })}
              className={btnSecondary}
            >
              <Printer className="h-4 w-4" /> Cetak A4
            </button>
            <button type="button" onClick={() => setViewing(null)} className={btnPrimary}>Tutup</button>
          </>
        )}
      >
        {viewing && (
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-2 gap-3 text-xs pb-3 border-b border-[#E4E7EC] dark:border-[#262B35]">
              <div><span className="text-[#6B7280]">Jenis:</span> <span className="font-medium">{viewing.jenisRapat}</span></div>
              <div><span className="text-[#6B7280]">Status:</span> <StatusText status={viewing.statusRapat} /></div>
              <div><span className="text-[#6B7280]">Tempat:</span> <span className="font-medium">{viewing.tempat || '—'}</span></div>
              <div><span className="text-[#6B7280]">Penanggung Jawab:</span> <span className="font-medium">{viewing.penanggungJawab || '—'}</span></div>
            </div>
            <div>
              <p className="text-xs font-semibold text-[#6B7280]">Agenda</p>
              <p className="mt-1 whitespace-pre-line">{viewing.agenda || '—'}</p>
            </div>
            <div>
              <p className="text-xs font-semibold text-[#6B7280]">Hasil Rapat</p>
              <p className="mt-1 whitespace-pre-line">{viewing.hasilRapat || '—'}</p>
            </div>
            <div>
              <p className="text-xs font-semibold text-[#6B7280]">Notulen</p>
              <p className="mt-1 whitespace-pre-line">{viewing.notulen || '—'}</p>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
