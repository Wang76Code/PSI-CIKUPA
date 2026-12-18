import { useCallback, useEffect, useState } from 'react';
import { Download, Printer, Save, Trash2 } from 'lucide-react';
import { STATUS_KEHADIRAN, formatIndonesianDate } from '../shared/schema';
import type { AnggotaRecord, KehadiranRecord, RapatRecord } from '../shared/schema';
import { apiRequest } from '../lib/api';
import { downloadPrintDocumentPdf, exportToExcel } from '../lib/exporters';
import type { PrintDocumentSpec } from '../lib/exporters';
import type { PageSharedProps } from '../lib/types';
import {
  EmptyState,
  ErrorBanner,
  StatusText,
  TableSkeleton,
  btnPrimary,
  btnSecondary,
  inputClass,
} from '../components/UiPrimitives';

interface DraftEntry {
  statusKehadiran: (typeof STATUS_KEHADIRAN)[number];
  jamKehadiran: string;
  catatan: string;
}

export function AbsensiPage({
  permissions,
  refreshKey,
  customLogoUrl,
  notify,
  confirm,
  onDataChanged,
  openPrintPreview,
  initialRapatId,
  onConsumedInitial,
}: PageSharedProps & {
  initialRapatId?: string;
  onConsumedInitial?: () => void;
}) {
  const [tab, setTab] = useState<'input' | 'rekap-rapat' | 'rekap-anggota' | 'rekap-desa'>('input');
  const [rapatList, setRapatList] = useState<RapatRecord[]>([]);
  const [anggotaList, setAnggotaList] = useState<AnggotaRecord[]>([]);
  const [allAbsensi, setAllAbsensi] = useState<KehadiranRecord[]>([]);
  const [selectedRapatId, setSelectedRapatId] = useState(initialRapatId || '');
  const [desaFilter, setDesaFilter] = useState('');
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<Record<string, DraftEntry>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialRapatId) {
      setSelectedRapatId(initialRapatId);
      setTab('input');
      onConsumedInitial?.();
    }
  }, [initialRapatId, onConsumedInitial]);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    Promise.all([
      apiRequest<{ items: RapatRecord[] }>('/rapat'),
      apiRequest<{ items: AnggotaRecord[] }>('/anggota', { query: { pageSize: 1000 } }),
      apiRequest<{ items: KehadiranRecord[] }>('/absensi'),
    ])
      .then(([rRes, aRes, kRes]) => {
        setRapatList(rRes.items);
        setAnggotaList(aRes.items);
        setAllAbsensi(kRes.items);
        setSelectedRapatId((prev) => prev || rRes.items[0]?.idRapat || '');
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Gagal memuat data absensi.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const existingForRapat = new Map(
    allAbsensi.filter((k) => k.idRapat === selectedRapatId).map((k) => [k.idAnggota, k]),
  );

  const selectedRapat = rapatList.find((r) => r.idRapat === selectedRapatId);
  const visibleAnggota = anggotaList.filter((a) => {
    if (desaFilter && a.desaKelurahan !== desaFilter) return false;
    if (search && !a.namaLengkap.toLowerCase().includes(search.toLowerCase()) && !a.idAnggota.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  const setStatusFor = (idAnggota: string, status: (typeof STATUS_KEHADIRAN)[number]) => {
    const nowTime = new Date().toTimeString().slice(0, 5);
    setDraft((prev) => ({
      ...prev,
      [idAnggota]: {
        statusKehadiran: status,
        jamKehadiran: prev[idAnggota]?.jamKehadiran || (status === 'Hadir' ? nowTime : ''),
        catatan: prev[idAnggota]?.catatan || '',
      },
    }));
  };

  const handleSaveBatch = () => {
    if (!selectedRapatId) return;
    const entries = Object.entries(draft).map(([idAnggota, d]) => {
      const m = anggotaList.find((a) => a.idAnggota === idAnggota);
      return {
        idAnggota,
        namaLengkap: m?.namaLengkap || idAnggota,
        desaKelurahan: m?.desaKelurahan || '',
        jabatan: m?.jabatan || '',
        ...d,
      };
    });
    if (entries.length === 0) {
      notify('info', 'Pilih status kehadiran minimal satu peserta terlebih dahulu.');
      return;
    }
    confirm({
      title: 'Simpan Daftar Hadir?',
      description: `Simpan ${entries.length} catatan kehadiran untuk rapat "${selectedRapat?.judulRapat || selectedRapatId}" ke sheet DAFTAR_HADIR.`,
      onConfirm: async () => {
        try {
          const res = await apiRequest<{ inserted: number; updated: number }>('/absensi/bulk', {
            method: 'POST',
            body: { idRapat: selectedRapatId, entries },
          });
          notify('success', `Absensi tersimpan: ${res.inserted} baru, ${res.updated} diperbarui.`);
          setDraft({});
          onDataChanged();
          load();
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal menyimpan absensi.');
        }
      },
    });
  };

  const handleDeleteEntry = (k: KehadiranRecord) => {
    confirm({
      title: 'Hapus Catatan Kehadiran?',
      description: `Hapus absensi ${k.namaLengkap} pada rapat ${k.judulRapat}.`,
      confirmLabel: 'Hapus',
      destructive: true,
      onConfirm: async () => {
        try {
          await apiRequest(`/absensi/${encodeURIComponent(k.idKehadiran)}`, { method: 'DELETE' });
          notify('success', 'Catatan kehadiran dihapus.');
          onDataChanged();
          load();
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal menghapus.');
        }
      },
    });
  };

  // Recap aggregations
  const buildRecap = (keyFn: (k: KehadiranRecord) => string, labelFn: (k: KehadiranRecord) => string) => {
    const map = new Map<string, { label: string; hadir: number; izin: number; sakit: number; alpha: number; total: number }>();
    for (const k of allAbsensi) {
      const key = keyFn(k);
      const cur = map.get(key) ?? { label: labelFn(k), hadir: 0, izin: 0, sakit: 0, alpha: 0, total: 0 };
      cur.total++;
      if (k.statusKehadiran === 'Hadir') cur.hadir++;
      else if (k.statusKehadiran === 'Izin') cur.izin++;
      else if (k.statusKehadiran === 'Sakit') cur.sakit++;
      else cur.alpha++;
      map.set(key, cur);
    }
    return [...map.values()].sort((a, b) => b.total - a.total);
  };

  const handleExport = async () => {
    try {
      const rows = allAbsensi
        .filter((k) => tab !== 'input' || !selectedRapatId || k.idRapat === selectedRapatId)
        .map((k, i) => [i + 1, k.tanggal, k.judulRapat, k.idAnggota, k.namaLengkap, k.desaKelurahan, k.statusKehadiran, k.jamKehadiran, k.catatan]);
      await exportToExcel({
        filename: `daftar-hadir-psi-${new Date().toISOString().slice(0, 10)}`,
        sheetName: 'DAFTAR_HADIR',
        title: 'Daftar Hadir Rapat & Kegiatan PSI DPC Cikupa',
        columns: ['No', 'Tanggal', 'Rapat', 'ID Anggota', 'Nama Lengkap', 'Desa / Kelurahan', 'Status', 'Jam', 'Catatan'],
        rows,
      });
      apiRequest('/logs/export', { method: 'POST', body: { sumber: 'DAFTAR_HADIR', format: 'xlsx', detail: `${rows.length} baris` } }).catch(() => {});
      notify('success', `Daftar hadir berhasil diunduh (${rows.length} baris Excel).`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal mengekspor daftar hadir.');
    }
  };

  const buildPrintSpec = (): Extract<PrintDocumentSpec, { kind: 'table' }> | null => {
    const dateStr = new Date().toISOString().slice(0, 10);
    if (tab === 'input') {
      if (!selectedRapatId) {
        notify('info', 'Pilih rapat terlebih dahulu untuk mencetak atau mengunduh daftar hadir.');
        return null;
      }
      let hadir = 0;
      let izin = 0;
      let sakit = 0;
      let alpha = 0;
      const rows = visibleAnggota.map((a, i) => {
        const saved = existingForRapat.get(a.idAnggota);
        const d = draft[a.idAnggota];
        const status = d?.statusKehadiran ?? saved?.statusKehadiran ?? '';
        const jam = d?.jamKehadiran ?? saved?.jamKehadiran ?? '';
        const note = d?.catatan ?? saved?.catatan ?? '';
        if (status === 'Hadir') hadir++;
        else if (status === 'Izin') izin++;
        else if (status === 'Sakit') sakit++;
        else if (status === 'Tanpa Keterangan') alpha++;
        return [i + 1, a.idAnggota, a.namaLengkap, a.desaKelurahan || '—', status || '—', jam || '—', note || '—', ''];
      });
      const subtitleParts = [
        selectedRapat ? formatIndonesianDate(selectedRapat.tanggal) : '',
        selectedRapat?.waktu ? selectedRapat.waktu : '',
        selectedRapat?.tempat ? selectedRapat.tempat : '',
        desaFilter ? `Wilayah: ${desaFilter}` : '',
      ].filter(Boolean);
      return {
        kind: 'table',
        filename: `daftar-hadir-${selectedRapatId}-${dateStr}.pdf`,
        title: `Daftar Hadir — ${selectedRapat?.judulRapat || selectedRapatId}`,
        subtitle: subtitleParts.join(' · ') || undefined,
        columns: ['No', 'ID Anggota', 'Nama Lengkap', 'Desa / Kelurahan', 'Status', 'Jam', 'Catatan', 'Paraf'],
        rows,
        orientation: 'landscape',
        summaryItems: [
          { label: 'Total Peserta', value: visibleAnggota.length },
          { label: 'Hadir', value: hadir },
          { label: 'Izin', value: izin },
          { label: 'Sakit', value: sakit },
          { label: 'Tanpa Ket.', value: alpha },
        ],
        showSignature: true,
        signatureRole: 'Pimpinan Rapat / Sekretaris',
        logSource: 'DAFTAR_HADIR',
      };
    }

    const recapRows =
      tab === 'rekap-rapat'
        ? buildRecap((k) => k.idRapat, (k) => `${formatIndonesianDate(k.tanggal)} · ${k.judulRapat}`)
        : tab === 'rekap-anggota'
          ? buildRecap((k) => k.idAnggota, (k) => `${k.namaLengkap} (${k.desaKelurahan})`)
          : buildRecap((k) => k.desaKelurahan || 'Lainnya', (k) => k.desaKelurahan || 'Lainnya');
    const labelHeader = tab === 'rekap-rapat' ? 'Rapat / Kegiatan' : tab === 'rekap-anggota' ? 'Anggota' : 'Desa / Kelurahan';
    const title =
      tab === 'rekap-rapat'
        ? 'Rekap Kehadiran per Rapat'
        : tab === 'rekap-anggota'
          ? 'Rekap Kehadiran per Anggota'
          : 'Rekap Kehadiran per Desa / Kelurahan';
    return {
      kind: 'table',
      filename: `${tab}-psi-cikupa-${dateStr}.pdf`,
      title,
      subtitle: `${recapRows.length} baris rekap · Total ${allAbsensi.length} catatan kehadiran`,
      columns: ['No', labelHeader, 'Hadir', 'Izin', 'Sakit', 'Tanpa Ket.', 'Total', '% Hadir'],
      rows: recapRows.map((r, i) => [
        i + 1,
        r.label,
        r.hadir,
        r.izin,
        r.sakit,
        r.alpha,
        r.total,
        r.total > 0 ? `${Math.round((r.hadir / r.total) * 100)}%` : '0%',
      ]),
      orientation: 'landscape',
      showSignature: true,
      logSource: 'DAFTAR_HADIR',
    };
  };

  const handleExportPdf = async () => {
    const spec = buildPrintSpec();
    if (!spec) return;
    try {
      await downloadPrintDocumentPdf(spec, customLogoUrl);
      apiRequest('/logs/export', { method: 'POST', body: { sumber: 'DAFTAR_HADIR', format: 'pdf', detail: spec.title } }).catch(() => {});
      notify('success', 'Dokumen absensi PDF berhasil diunduh.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal membuat file PDF absensi.');
    }
  };

  const handlePrint = () => {
    const spec = buildPrintSpec();
    if (spec) openPrintPreview(spec);
  };

  const draftCount = Object.keys(draft).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 no-print">
        <div>
          <h1 className="font-display text-2xl font-bold">Absensi & Daftar Hadir</h1>
          <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] mt-0.5 tabular-nums">{allAbsensi.length} total catatan kehadiran</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={handleExport} className={btnSecondary}><Download className="h-4 w-4" /> Excel</button>
          <button type="button" onClick={handleExportPdf} className={btnSecondary}><Download className="h-4 w-4" /> PDF</button>
          <button type="button" onClick={handlePrint} className={btnSecondary}><Printer className="h-4 w-4" /> Cetak A4</button>
          {tab === 'input' && permissions.canManageAbsensi && draftCount > 0 && (
            <button type="button" onClick={handleSaveBatch} className={btnPrimary}>
              <Save className="h-4 w-4" /> Simpan ({draftCount})
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1 p-1 rounded-lg bg-[#E4E7EC]/60 dark:bg-[#1C2028] w-fit overflow-x-auto max-w-full no-print">
        {[
          ['input', 'Input Daftar Hadir'],
          ['rekap-rapat', 'Rekap per Rapat'],
          ['rekap-anggota', 'Rekap per Anggota'],
          ['rekap-desa', 'Rekap per Desa'],
        ].map(([k, lbl]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k as typeof tab)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
              tab === k ? 'bg-white dark:bg-[#14171C] shadow-sm text-[#111827] dark:text-[#F3F4F6]' : 'text-[#4B5563] dark:text-[#9CA3AF]'
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}

      {loading ? (
        <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C]">
          <TableSkeleton rows={6} cols={5} />
        </div>
      ) : tab === 'input' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2.5 no-print">
            <select
              value={selectedRapatId}
              onChange={(e) => { setSelectedRapatId(e.target.value); setDraft({}); }}
              aria-label="Pilih rapat"
              className={`${inputClass} max-w-md`}
            >
              <option value="">— Pilih Rapat / Kegiatan —</option>
              {rapatList.map((r) => (
                <option key={r.idRapat} value={r.idRapat}>
                  {formatIndonesianDate(r.tanggal)} · {r.judulRapat}
                </option>
              ))}
            </select>
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Cari nama anggota..." className={`${inputClass} max-w-xs`} />
            <select value={desaFilter} onChange={(e) => setDesaFilter(e.target.value)} aria-label="Filter desa" className="px-3 py-2 text-sm rounded-lg border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#1C2028]">
              <option value="">Semua Desa</option>
              {[...new Set(anggotaList.map((a) => a.desaKelurahan).filter(Boolean))].sort().map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </div>

          <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden print-area">
            {!selectedRapatId ? (
              <EmptyState title="Pilih rapat terlebih dahulu" description="Buat jadwal di menu Rapat lalu pilih di sini untuk mencatat kehadiran." />
            ) : visibleAnggota.length === 0 ? (
              <EmptyState title="Belum ada anggota dalam daftar" description="Tambahkan data anggota terlebih dahulu agar dapat diabsen." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-xs font-medium text-[#4B5563] border-b border-[#E4E7EC] dark:border-[#262B35]">
                    <tr>
                      <th className="px-4 py-2.5">Nama Lengkap</th>
                      <th className="px-4 py-2.5">Desa</th>
                      <th className="px-4 py-2.5">Status Kehadiran</th>
                      <th className="px-4 py-2.5 w-28">Jam</th>
                      <th className="px-4 py-2.5">Catatan</th>
                      <th className="px-4 py-2.5 text-right no-print">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                    {visibleAnggota.map((a) => {
                      const saved = existingForRapat.get(a.idAnggota);
                      const d = draft[a.idAnggota];
                      const currentStatus = d?.statusKehadiran ?? saved?.statusKehadiran ?? '';
                      const currentJam = d?.jamKehadiran ?? saved?.jamKehadiran ?? '';
                      const currentNote = d?.catatan ?? saved?.catatan ?? '';
                      return (
                        <tr key={a.idAnggota} className={d ? 'bg-[#FEF2F2]/40 dark:bg-[#2F1518]/30' : ''}>
                          <td className="px-4 py-2.5">
                            <p className="font-medium text-xs sm:text-sm">{a.namaLengkap}</p>
                            <p className="font-mono text-[11px] text-[#6B7280]">{a.idAnggota}</p>
                          </td>
                          <td className="px-4 py-2.5 text-xs whitespace-nowrap">{a.desaKelurahan}</td>
                          <td className="px-4 py-2.5">
                            {permissions.canManageAbsensi ? (
                              <div className="flex flex-wrap gap-1 no-print">
                                {STATUS_KEHADIRAN.map((st) => (
                                  <button
                                    key={st}
                                    type="button"
                                    onClick={() => setStatusFor(a.idAnggota, st)}
                                    className={`px-2 py-1 text-[11px] font-medium rounded border transition-colors ${
                                      currentStatus === st
                                        ? 'border-[#C81E2B] bg-[#C81E2B] text-white'
                                        : 'border-[#D0D5DD] dark:border-[#343B48] text-[#4B5563] dark:text-[#D1D5DB] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028]'
                                    }`}
                                  >
                                    {st === 'Tanpa Keterangan' ? 'Alpha' : st}
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <StatusText status={currentStatus || '—'} className="text-xs" />
                            )}
                            <span className="hidden print:inline text-xs">{currentStatus || '—'}</span>
                          </td>
                          <td className="px-4 py-2.5">
                            <input
                              type="time"
                              disabled={!permissions.canManageAbsensi}
                              value={currentJam}
                              onChange={(e) =>
                                setDraft((prev) => ({
                                  ...prev,
                                  [a.idAnggota]: {
                                    statusKehadiran: (currentStatus || 'Hadir') as DraftEntry['statusKehadiran'],
                                    jamKehadiran: e.target.value,
                                    catatan: currentNote,
                                  },
                                }))
                              }
                              className="px-2 py-1 text-xs rounded border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#1C2028] font-mono w-full"
                            />
                          </td>
                          <td className="px-4 py-2.5">
                            <input
                              type="text"
                              disabled={!permissions.canManageAbsensi}
                              value={currentNote}
                              onChange={(e) =>
                                setDraft((prev) => ({
                                  ...prev,
                                  [a.idAnggota]: {
                                    statusKehadiran: (currentStatus || 'Hadir') as DraftEntry['statusKehadiran'],
                                    jamKehadiran: currentJam,
                                    catatan: e.target.value,
                                  },
                                }))
                              }
                              placeholder="Opsional..."
                              className="px-2 py-1 text-xs rounded border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#1C2028] w-full min-w-[120px]"
                            />
                          </td>
                          <td className="px-4 py-2.5 text-right no-print">
                            {saved && permissions.canDeleteAnggota && (
                              <button type="button" onClick={() => handleDeleteEntry(saved)} className="p-1.5 rounded hover:bg-[#FEF2F2] text-[#B91C1C]" title="Hapus catatan">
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
        </div>
      ) : (
        <RecapTable
          rows={
            tab === 'rekap-rapat'
              ? buildRecap((k) => k.idRapat, (k) => `${formatIndonesianDate(k.tanggal)} · ${k.judulRapat}`)
              : tab === 'rekap-anggota'
                ? buildRecap((k) => k.idAnggota, (k) => `${k.namaLengkap} (${k.desaKelurahan})`)
                : buildRecap((k) => k.desaKelurahan || 'Lainnya', (k) => k.desaKelurahan || 'Lainnya')
          }
          labelHeader={tab === 'rekap-rapat' ? 'Rapat / Kegiatan' : tab === 'rekap-anggota' ? 'Anggota' : 'Desa / Kelurahan'}
        />
      )}
    </div>
  );
}

function RecapTable({
  rows,
  labelHeader,
}: {
  rows: Array<{ label: string; hadir: number; izin: number; sakit: number; alpha: number; total: number }>;
  labelHeader: string;
}) {
  return (
    <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden print-area">
      {rows.length === 0 ? (
        <EmptyState title="Belum ada rekap kehadiran" description="Rekap akan terbentuk otomatis setelah daftar hadir disimpan." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-xs font-medium text-[#4B5563] border-b border-[#E4E7EC] dark:border-[#262B35]">
              <tr>
                <th className="px-4 py-2.5">{labelHeader}</th>
                <th className="px-4 py-2.5 text-right">Hadir</th>
                <th className="px-4 py-2.5 text-right">Izin</th>
                <th className="px-4 py-2.5 text-right">Sakit</th>
                <th className="px-4 py-2.5 text-right">Tanpa Ket.</th>
                <th className="px-4 py-2.5 text-right">Total</th>
                <th className="px-4 py-2.5 text-right">% Hadir</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
              {rows.map((r) => (
                <tr key={r.label}>
                  <td className="px-4 py-2.5 font-medium">{r.label}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-[#15803D]">{r.hadir}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-[#B45309]">{r.izin}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-[#B91C1C]">{r.sakit}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-[#B91C1C]">{r.alpha}</td>
                  <td className="px-4 py-2.5 text-right font-mono font-semibold">{r.total}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs">{r.total > 0 ? `${Math.round((r.hadir / r.total) * 100)}%` : '0%'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
