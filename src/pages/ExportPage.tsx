import { useState } from 'react';
import { Download, Loader2, Printer } from 'lucide-react';
import { OFFICIAL_VILLAGES, SHEET_HEADERS, STATUS_KEANGGOTAAN } from '../shared/schema';
import type { AnggotaRecord, JabatanRecord, KehadiranRecord, LogRecord, PengurusRecord, RapatRecord, WilayahRecord } from '../shared/schema';
import { apiRequest } from '../lib/api';
import { exportToCsv, exportToExcel, exportToPdf } from '../lib/exporters';
import type { PageSharedProps } from '../lib/types';
import { btnPrimary, btnSecondary, inputClass, labelClass } from '../components/UiPrimitives';

export function ExportPage({ permissions, customLogoUrl, notify, openPrintPreview }: PageSharedProps) {
  const [module, setModule] = useState<'anggota' | 'dpc' | 'dprt' | 'wilayah' | 'jabatan' | 'rapat' | 'absensi' | 'log'>('anggota');
  const [desa, setDesa] = useState(permissions.allowedVillage || '');
  const [status, setStatus] = useState('');
  const [gender, setGender] = useState('');
  const [busy, setBusy] = useState(false);

  const runExport = async (format: 'xlsx' | 'csv' | 'pdf' | 'print') => {
    setBusy(true);
    try {
      let title = '';
      let columns: string[] = [];
      let rows: Array<Array<string | number>> = [];
      let pdfColumns: string[] | null = null;
      let pdfRows: Array<Array<string | number>> | null = null;
      const dateStr = new Date().toISOString().slice(0, 10);
      const filterNotes: string[] = [];

      if (module === 'anggota') {
        const res = await apiRequest<{ items: AnggotaRecord[] }>('/anggota', {
          query: { desa, status, gender, includeArchive: status === 'Arsip' ? '1' : '', pageSize: 5000 },
        });
        title = 'Data Anggota PSI DPC Kecamatan Cikupa';
        columns = [...SHEET_HEADERS.ANGGOTA];
        rows = res.items.map((a) => [a.idAnggota, a.namaLengkap, a.nik, a.jenisKelamin, a.tempatLahir, a.tanggalLahir, a.umur, a.alamatLengkap, a.rtRw, a.desaKelurahan, a.noTelepon, a.email, a.jabatan, a.tanggalBergabung, a.statusKeanggotaan, a.keterangan]);
        pdfColumns = ['No', 'ID Anggota', 'Nama Lengkap', 'NIK', 'L/P', 'Desa / Kelurahan', 'No. HP / WA', 'Jabatan', 'Status'];
        pdfRows = res.items.map((a, i) => [
          i + 1,
          a.idAnggota,
          a.namaLengkap,
          a.nik || '—',
          a.jenisKelamin === 'Laki-laki' ? 'L' : a.jenisKelamin === 'Perempuan' ? 'P' : '—',
          a.desaKelurahan || '—',
          a.noTelepon || '—',
          a.jabatan || '—',
          a.statusKeanggotaan || '—',
        ]);
        if (desa) filterNotes.push(`Desa: ${desa}`);
        if (status) filterNotes.push(`Status: ${status}`);
        if (gender) filterNotes.push(`Gender: ${gender}`);
      } else if (module === 'dpc' || module === 'dprt') {
        const res = await apiRequest<{ items: PengurusRecord[] }>(`/pengurus/${module}`);
        const list = res.items.filter((p) => !desa || p.desaKelurahan === desa);
        title = `Data Pengurus ${module.toUpperCase()} PSI Kecamatan Cikupa`;
        columns = [...SHEET_HEADERS.PENGURUS_DPC];
        rows = list.map((p) => [p.idAnggota, p.namaLengkap, p.nik, p.jenisKelamin, p.tempatLahir, p.tanggalLahir, p.umur, p.jabatan, p.desaKelurahan, p.noTelepon, p.email, p.statusPengurus, p.keterangan]);
        pdfColumns = ['No', 'ID Anggota', 'Nama Lengkap', 'NIK', 'Jabatan', 'Desa / Kelurahan', 'No. HP / WA', 'Status'];
        pdfRows = list.map((p, i) => [
          i + 1,
          p.idAnggota,
          p.namaLengkap,
          p.nik || '—',
          p.jabatan || '—',
          p.desaKelurahan || '—',
          p.noTelepon || '—',
          p.statusPengurus || '—',
        ]);
        if (desa) filterNotes.push(`Desa: ${desa}`);
      } else if (module === 'wilayah') {
        const res = await apiRequest<{ items: WilayahRecord[] }>('/wilayah');
        title = 'Rekapitulasi Wilayah PSI Kecamatan Cikupa';
        columns = ['Kode', 'Desa / Kelurahan', 'Total', 'Aktif', 'Belum Verifikasi', 'Tidak Aktif', 'Laki-laki', 'Perempuan', 'DPRt'];
        rows = res.items.map((w) => [w.kodeDesa, w.desaKelurahan, w.totalAnggota ?? 0, w.aktif ?? 0, w.belumVerifikasi ?? 0, w.tidakAktif ?? 0, w.lakiLaki ?? 0, w.perempuan ?? 0, w.jumlahDprt ?? 0]);
      } else if (module === 'jabatan') {
        const res = await apiRequest<{ items: JabatanRecord[] }>('/jabatan');
        title = 'Master Jabatan PSI DPC Cikupa';
        columns = ['ID_JABATAN', 'TINGKAT', 'NAMA_JABATAN', 'URUTAN', 'STATUS'];
        rows = res.items.map((j) => [j.idJabatan, j.tingkat, j.namaJabatan, j.urutan, j.status]);
      } else if (module === 'rapat') {
        const res = await apiRequest<{ items: RapatRecord[] }>('/rapat');
        title = 'Data Rapat & Kegiatan PSI DPC Cikupa';
        columns = ['ID Rapat', 'Judul', 'Jenis', 'Tanggal', 'Waktu', 'Tempat', 'Tingkat', 'Status', 'Penanggung Jawab'];
        rows = res.items.map((r) => [r.idRapat, r.judulRapat, r.jenisRapat, r.tanggal, r.waktu, r.tempat, r.tingkat, r.statusRapat, r.penanggungJawab]);
      } else if (module === 'absensi') {
        const res = await apiRequest<{ items: KehadiranRecord[] }>('/absensi');
        title = 'Data Absensi PSI DPC Cikupa';
        columns = ['Tanggal', 'Rapat', 'ID Anggota', 'Nama Lengkap', 'Desa', 'Status', 'Jam', 'Catatan'];
        rows = res.items.map((k) => [k.tanggal, k.judulRapat, k.idAnggota, k.namaLengkap, k.desaKelurahan, k.statusKehadiran, k.jamKehadiran, k.catatan]);
      } else if (module === 'log') {
        const res = await apiRequest<{ items: LogRecord[] }>('/logs', { query: { pageSize: 200 } });
        title = 'Log Aktivitas Pengguna';
        columns = ['Timestamp', 'User', 'Aksi', 'Sumber', 'Keterangan'];
        rows = res.items.map((l) => [l.timestamp, l.user, l.aksi, l.sumber, l.keterangan]);
      }

      const fname = `export-${module}-psi-cikupa-${dateStr}`;
      const printCols = pdfColumns ?? columns;
      const printRows = pdfRows ?? rows;
      const subtitle = [`${rows.length} baris data`, ...filterNotes].join(' · ');
      const orientation = printCols.length > 6 || module === 'log' ? 'landscape' : 'portrait';

      if (format === 'print') {
        openPrintPreview({
          kind: 'table',
          filename: `${fname}.pdf`,
          title,
          subtitle,
          columns: printCols,
          rows: printRows,
          orientation,
          showSignature: module !== 'log',
          logSource: module.toUpperCase(),
        });
        return;
      }

      if (format === 'xlsx') {
        await exportToExcel({ filename: fname, sheetName: module.toUpperCase(), title, subtitle, columns, rows });
      } else if (format === 'csv') {
        exportToCsv({ filename: fname, columns, rows });
      } else {
        await exportToPdf({
          filename: fname,
          title,
          subtitle,
          columns: printCols,
          rows: printRows,
          orientation,
          customLogoUrl,
          showSignature: module !== 'log',
        });
      }

      await apiRequest('/logs/export', { method: 'POST', body: { sumber: module.toUpperCase(), format, detail: `${rows.length} baris` } }).catch(() => {});
      notify('success', `Berhasil mengekspor ${rows.length} baris (${format.toUpperCase()}).`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal mengekspor data.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h1 className="font-display text-2xl font-bold">Export Data</h1>
        <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">
          Unduh data asli Google Sheets dalam format Excel (.xlsx), CSV, atau PDF sesuai filter dan hak akses Anda
        </p>
      </div>

      <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-6 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className={labelClass}>Modul / Dataset</label>
            <select value={module} onChange={(e) => setModule(e.target.value as typeof module)} className={inputClass}>
              <option value="anggota">Data Anggota (ANGGOTA)</option>
              <option value="dpc">Pengurus DPC</option>
              <option value="dprt">Pengurus DPRt</option>
              <option value="wilayah">Rekapitulasi Wilayah</option>
              <option value="jabatan">Master Jabatan</option>
              <option value="rapat">Data Rapat & Kegiatan</option>
              <option value="absensi">Daftar Hadir / Absensi</option>
              {permissions.canViewLogs && <option value="log">Log Aktivitas</option>}
            </select>
          </div>
          {(module === 'anggota' || module === 'dprt') && (
            <div>
              <label className={labelClass}>Filter Desa / Kelurahan</label>
              <select disabled={!permissions.isAllRegions} value={desa} onChange={(e) => setDesa(e.target.value)} className={inputClass}>
                <option value="">Semua Desa</option>
                {OFFICIAL_VILLAGES.map((v) => <option key={v.kode} value={v.nama}>{v.nama}</option>)}
              </select>
            </div>
          )}
          {module === 'anggota' && (
            <>
              <div>
                <label className={labelClass}>Filter Status Keanggotaan</label>
                <select value={status} onChange={(e) => setStatus(e.target.value)} className={inputClass}>
                  <option value="">Semua (non-arsip)</option>
                  {STATUS_KEANGGOTAAN.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div>
                <label className={labelClass}>Filter Jenis Kelamin</label>
                <select value={gender} onChange={(e) => setGender(e.target.value)} className={inputClass}>
                  <option value="">Semua</option>
                  <option value="Laki-laki">Laki-laki</option>
                  <option value="Perempuan">Perempuan</option>
                </select>
              </div>
            </>
          )}
        </div>

        <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
          File Excel/CSV memuat seluruh kolom asli dan diamankan dari formula berbahaya. Format PDF & Cetak A4 menampilkan kolom utama dengan kop surat resmi PSI dan nomor halaman, serta setiap aktivitas export tercatat pada LOG_AKTIVITAS.
        </p>

        <div className="flex flex-wrap items-center gap-2.5 pt-2">
          <button type="button" disabled={busy} onClick={() => runExport('xlsx')} className={btnPrimary}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Export Excel (.xlsx)
          </button>
          <button type="button" disabled={busy} onClick={() => runExport('csv')} className={btnSecondary}>
            <Download className="h-4 w-4" /> Export CSV
          </button>
          <button type="button" disabled={busy} onClick={() => runExport('pdf')} className={btnSecondary}>
            <Download className="h-4 w-4" /> Download PDF
          </button>
          <button type="button" disabled={busy} onClick={() => runExport('print')} className={btnSecondary}>
            <Printer className="h-4 w-4" /> Cetak A4
          </button>
        </div>
      </div>
    </div>
  );
}
