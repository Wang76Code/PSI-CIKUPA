import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, FileSpreadsheet, Printer, RefreshCw } from 'lucide-react';
import { getCoordPermissions, isTaskOverdue } from '../shared/coordinationSchema';
import type {
  CoordUserDoc,
  FollowUpTaskDoc,
  MeetingAttendanceDoc,
  MeetingDecisionDoc,
  MeetingDoc,
} from '../shared/coordinationSchema';
import { OFFICIAL_VILLAGES } from '../shared/schema';
import {
  listDecisions,
  listFollowUpTasks,
  listMeetingAttendance,
  listMeetings,
  syncMeetingsToGoogleSheets,
} from '../lib/coordinationClient';
import { formatUserFriendlyFirestoreError } from '../lib/firestoreClient';
import { exportToCsv, exportToExcel } from '../lib/exporters';
import type { PrintDocumentSpec } from '../lib/exporters';

const REPORT_TYPES = [
  { id: 'bulanan', label: '1. Laporan Kegiatan Rapat Bulanan' },
  { id: 'per-dprt', label: '2. Laporan Rapat per DPRt' },
  { id: 'kehadiran', label: '3. Laporan Kehadiran Pengurus' },
  { id: 'konsolidasi', label: '4. Laporan Hasil Konsolidasi' },
  { id: 'keputusan', label: '5. Laporan Keputusan Rapat' },
  { id: 'tindak-lanjut', label: '6. Laporan Tindak Lanjut' },
  { id: 'aktivitas', label: '7. Laporan Aktivitas Organisasi' },
  { id: 'evaluasi', label: '8. Laporan Evaluasi Pelaksanaan Agenda' },
] as const;

type ReportId = (typeof REPORT_TYPES)[number]['id'];

export function LaporanKoordinasiPage({
  coordUser,
  sheetsConnected,
  openPrintPreview,
  notify,
}: {
  coordUser: CoordUserDoc;
  sheetsConnected: boolean;
  openPrintPreview: (spec: PrintDocumentSpec) => void;
  notify: (type: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const perms = useMemo(() => getCoordPermissions(coordUser), [coordUser]);
  const [reportId, setReportId] = useState<ReportId>('bulanan');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  const [meetings, setMeetings] = useState<MeetingDoc[]>([]);
  const [attendance, setAttendance] = useState<MeetingAttendanceDoc[]>([]);
  const [decisions, setDecisions] = useState<MeetingDecisionDoc[]>([]);
  const [tasks, setTasks] = useState<FollowUpTaskDoc[]>([]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [m, a, d, t] = await Promise.all([
        listMeetings(coordUser, false),
        listMeetingAttendance(),
        listDecisions(undefined, coordUser),
        listFollowUpTasks(coordUser),
      ]);
      setMeetings(m);
      setAttendance(a);
      setDecisions(d);
      setTasks(t);
    } catch (err) {
      notify('error', formatUserFriendlyFirestoreError(err));
    } finally {
      setLoading(false);
    }
  }, [coordUser, notify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredMeetings = useMemo(
    () => meetings.filter((m) => (!dateFrom || m.tanggal >= dateFrom) && (!dateTo || m.tanggal <= dateTo)),
    [meetings, dateFrom, dateTo],
  );
  const meetingIds = useMemo(() => new Set(filteredMeetings.map((m) => m.id)), [filteredMeetings]);

  const built = useMemo<{ title: string; columns: string[]; rows: Array<Array<string | number>> }>(() => {
    const fAtt = attendance.filter((a) => meetingIds.has(a.meetingId));
    const fDec = decisions.filter((d) => meetingIds.has(d.meetingId));
    const fTask = tasks.filter((t) => meetingIds.has(t.meetingId));

    if (reportId === 'bulanan') {
      return {
        title: 'Laporan Kegiatan Rapat Bulanan',
        columns: ['No. Agenda', 'Tanggal', 'Judul Rapat', 'Jenis', 'Tingkat', 'Wilayah', 'Lokasi', 'Hadir', 'Status'],
        rows: filteredMeetings.map((m) => [m.nomorAgenda, m.tanggal, m.judul, m.meetingTypeName, m.tingkat, m.villageName || 'SEMUA', m.lokasi, m.totalHadir, m.status]),
      };
    }
    if (reportId === 'per-dprt') {
      return {
        title: 'Laporan Rekapitulasi Rapat per DPRt',
        columns: ['Kode Desa', 'DPRt / Desa', 'Total Rapat', 'Selesai', 'Total Undangan', 'Total Hadir', 'Tingkat Hadir (%)'],
        rows: OFFICIAL_VILLAGES.map((v) => {
          const ms = filteredMeetings.filter((m) => m.villageCode === v.kode);
          const done = ms.filter((m) => m.status === 'Selesai').length;
          const inv = ms.reduce((a, b) => a + (b.totalDiundang || 0), 0);
          const had = ms.reduce((a, b) => a + (b.totalHadir || 0), 0);
          const pct = inv > 0 ? Math.round((had / inv) * 1000) / 10 : 0;
          return [v.kode, v.nama, ms.length, done, inv, had, `${pct}%`];
        }),
      };
    }
    if (reportId === 'kehadiran') {
      const mMap = new Map(filteredMeetings.map((m) => [m.id, m]));
      return {
        title: 'Laporan Kehadiran Pengurus & Peserta',
        columns: ['Tanggal', 'Rapat', 'Nama Peserta', 'Jabatan', 'Status Kehadiran', 'Check-In', 'Check-Out', 'Metode'],
        rows: fAtt.map((a) => {
          const mt = mMap.get(a.meetingId);
          return [mt?.tanggal || '—', mt?.judul || '—', a.participantName, a.jabatan || '—', a.statusKehadiran, a.checkInTime || '—', a.checkOutTime || '—', a.metode];
        }),
      };
    }
    if (reportId === 'konsolidasi') {
      const konsol = filteredMeetings.filter((m) => m.meetingTypeName.toLowerCase().includes('konsolidasi'));
      return {
        title: 'Laporan Hasil Konsolidasi Organisasi',
        columns: ['No. Agenda', 'Tanggal', 'Judul', 'Tingkat', 'Wilayah', 'Pimpinan', 'Target Hasil', 'Status'],
        rows: konsol.map((m) => [m.nomorAgenda, m.tanggal, m.judul, m.tingkat, m.villageName || 'SEMUA', m.pimpinanNama || '—', m.targetHasil || '—', m.status]),
      };
    }
    if (reportId === 'keputusan') {
      return {
        title: 'Laporan Keputusan Rapat',
        columns: ['No. Keputusan', 'Rapat', 'Isi Keputusan', 'Penanggung Jawab', 'Target', 'Prioritas', 'Status Tugas'],
        rows: fDec.map((d) => [d.nomorKeputusan, d.meetingTitle, d.isiKeputusan, d.penanggungJawab || '—', d.targetPenyelesaian || '—', d.prioritas, d.convertedTaskId ? 'Terkonversi' : 'Belum dikonversi']),
      };
    }
    if (reportId === 'tindak-lanjut') {
      return {
        title: 'Laporan Monitoring Tindak Lanjut',
        columns: ['No. Keputusan', 'Rapat', 'Deskripsi', 'PJ', 'Target', 'Status', 'Tenggat'],
        rows: fTask.map((t) => [t.nomorKeputusan, t.meetingTitle, t.deskripsi, t.penanggungJawab || '—', t.targetPenyelesaian || '—', t.status, isTaskOverdue(t) ? 'TERLAMBAT' : 'Normal']),
      };
    }
    if (reportId === 'aktivitas') {
      const byType = new Map<string, number>();
      for (const m of filteredMeetings) byType.set(m.meetingTypeName, (byType.get(m.meetingTypeName) ?? 0) + 1);
      return {
        title: 'Laporan Aktivitas Organisasi per Kategori Rapat',
        columns: ['Kategori Rapat', 'Jumlah Kegiatan', 'Persentase'],
        rows: Array.from(byType.entries()).map(([k, v]) => [k, v, `${filteredMeetings.length > 0 ? Math.round((v / filteredMeetings.length) * 1000) / 10 : 0}%`]),
      };
    }
    return {
      title: 'Laporan Evaluasi Pelaksanaan Agenda',
      columns: ['Status Rapat', 'Jumlah', 'Persentase'],
      rows: ['Terjadwal', 'Berlangsung', 'Selesai', 'Ditunda', 'Dibatalkan'].map((st) => {
        const cnt = filteredMeetings.filter((m) => m.status === st).length;
        return [st, cnt, `${filteredMeetings.length > 0 ? Math.round((cnt / filteredMeetings.length) * 1000) / 10 : 0}%`];
      }),
    };
  }, [reportId, filteredMeetings, attendance, decisions, tasks, meetingIds]);

  const handleSyncSheets = async () => {
    setSyncing(true);
    try {
      const res = await syncMeetingsToGoogleSheets(coordUser, filteredMeetings);
      notify('success', `Sinkronisasi Google Sheets selesai: ${res.created} baru, ${res.updated} diperbarui, ${res.skipped} dilewati.`);
      await loadData();
    } catch (err) {
      notify('error', formatUserFriendlyFirestoreError(err));
    } finally {
      setSyncing(false);
    }
  };

  const fname = `Laporan-${reportId}-PSI-Cikupa`;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-[#111827] dark:text-[#F3F4F6]">
            Laporan Otomatis & Ekspor Rekapitulasi
          </h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            8 jenis laporan otomatis dalam format PDF, Excel, CSV, dan Cetak A4 langsung.
          </p>
        </div>
        <button type="button" onClick={loadData} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer self-start">
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Muat Ulang
        </button>
      </div>

      {/* Controlled Google Sheets Sync Card */}
      {perms.canSyncSheets && (
        <div className="p-4 rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs">
            <FileSpreadsheet className="h-5 w-5 text-[#15803D] shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-[#111827] dark:text-[#F3F4F6]">
                Sinkronisasi Terkontrol ke Google Sheets (Tab RAPAT)
              </p>
              <p className="text-[#6B7280] mt-0.5">
                {sheetsConnected
                  ? 'Sinkronisasi otomatis mencegah duplikasi berdasarkan ID & kombinasi judul+tanggal. Database utama tetap di Firestore.'
                  : 'Hubungkan Google Sheets terlebih dahulu melalui sidebar jika ingin menyalin rekap rapat ke spreadsheet.'}
              </p>
            </div>
          </div>
          {sheetsConnected && (
            <button
              type="button"
              disabled={syncing || filteredMeetings.length === 0}
              onClick={handleSyncSheets}
              className="px-4 py-2 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold disabled:opacity-50 shrink-0 cursor-pointer"
            >
              {syncing ? 'Menyinkronkan...' : `Sinkronkan (${filteredMeetings.length} rapat)`}
            </button>
          )}
        </div>
      )}

      {/* Controls */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 p-4 rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] text-xs">
        <div className="md:col-span-2">
          <label className="block font-medium mb-1">Jenis Laporan</label>
          <select value={reportId} onChange={(e) => setReportId(e.target.value as ReportId)} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]">
            {REPORT_TYPES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>
        </div>
        <div>
          <label className="block font-medium mb-1">Dari Tanggal</label>
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
        </div>
        <div>
          <label className="block font-medium mb-1">Sampai Tanggal</label>
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
        </div>
      </div>

      {/* Export bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-sm font-bold">{built.title} ({built.rows.length} baris)</h2>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => exportToCsv({ filename: fname, columns: built.columns, rows: built.rows })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </button>
          <button
            type="button"
            onClick={() => void exportToExcel({ filename: fname, sheetName: reportId, title: built.title, columns: built.columns, rows: built.rows })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" /> Excel (.xlsx)
          </button>
          <button
            type="button"
            onClick={() =>
              openPrintPreview({
                kind: 'table',
                filename: `${fname}.pdf`,
                title: built.title,
                subtitle: `Periode: ${dateFrom || 'Awal'} s.d. ${dateTo || 'Sekarang'}`,
                columns: built.columns,
                rows: built.rows,
                orientation: built.columns.length > 6 ? 'landscape' : 'portrait',
                showSignature: true,
                signatureRole: 'Ketua / Sekretaris DPC PSI Cikupa',
              })
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C81E2B] text-white text-xs font-semibold cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" /> Cetak / PDF A4
          </button>
        </div>
      </div>

      {/* Preview Table */}
      <div className="rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-[#F8F9FA] dark:bg-[#0D0F12] border-b border-[#E4E7EC] dark:border-[#262B35]">
            <tr>
              {built.columns.map((c) => <th key={c} className="px-4 py-2.5 font-semibold whitespace-nowrap">{c}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
            {built.rows.length === 0 ? (
              <tr><td colSpan={built.columns.length} className="px-4 py-8 text-center text-[#6B7280]">Tidak ada data untuk laporan ini.</td></tr>
            ) : (
              built.rows.map((r, i) => (
                <tr key={i} className="hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028]/50">
                  {r.map((cell, ci) => <td key={ci} className="px-4 py-2">{String(cell)}</td>)}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
