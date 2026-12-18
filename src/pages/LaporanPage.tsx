import { useCallback, useEffect, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { OFFICIAL_VILLAGES, REPORT_DEFINITIONS } from '../shared/schema';
import type { RapatRecord, ReportType } from '../shared/schema';
import { apiRequest } from '../lib/api';
import { exportToExcel, exportToPdf } from '../lib/exporters';
import type { PageSharedProps } from '../lib/types';
import {
  EmptyState,
  ErrorBanner,
  OfficialLetterhead,
  TableSkeleton,
  btnSecondary,
  inputClass,
} from '../components/UiPrimitives';

interface ReportPayload {
  type: ReportType;
  title: string;
  subtitle: string;
  generatedAt: string;
  columns: string[];
  rows: string[][];
  total: number;
}

export function LaporanPage({ permissions, refreshKey, customLogoUrl, notify, openPrintPreview }: PageSharedProps) {
  const [selected, setSelected] = useState<ReportType>('all-anggota');
  const [desa, setDesa] = useState(permissions.allowedVillage || '');
  const [gender, setGender] = useState('');
  const [idRapat, setIdRapat] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [rapatList, setRapatList] = useState<RapatRecord[]>([]);
  const [report, setReport] = useState<ReportPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ items: RapatRecord[] }>('/rapat')
      .then((res) => setRapatList(res.items))
      .catch(() => {});
  }, [refreshKey]);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    apiRequest<ReportPayload>(`/reports/${selected}`, {
      query: { desa, gender, idRapat, dateFrom, dateTo },
    })
      .then((res) => setReport(res))
      .catch((err) => setError(err instanceof Error ? err.message : 'Gagal memuat laporan.'))
      .finally(() => setLoading(false));
  }, [selected, desa, gender, idRapat, dateFrom, dateTo]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const available = REPORT_DEFINITIONS.filter((r) => r.id !== 'laporan-aktivitas' || permissions.canViewLogs);
  const needsDesa = ['anggota-per-desa', 'anggota-aktif', 'anggota-tidak-aktif', 'anggota-gender', 'pengurus-dprt', 'struktur-dprt', 'laporan-absensi'].includes(selected);
  const needsGender = selected === 'anggota-gender';
  const needsRapat = selected === 'laporan-absensi';
  const needsDate = ['laporan-rapat', 'laporan-aktivitas'].includes(selected);

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    if (!report) return;
    try {
      const fname = `laporan-${report.type}-${new Date().toISOString().slice(0, 10)}`;
      if (format === 'xlsx') {
        await exportToExcel({
          filename: fname,
          sheetName: report.type.slice(0, 28),
          title: report.title,
          subtitle: report.subtitle,
          columns: report.columns,
          rows: report.rows,
        });
      } else {
        await exportToPdf({
          filename: fname,
          title: report.title,
          subtitle: `${report.subtitle} · ${report.total} baris`,
          columns: report.columns,
          rows: report.rows,
          customLogoUrl,
          showSignature: true,
        });
      }
      apiRequest('/logs/export', { method: 'POST', body: { sumber: 'LAPORAN', format, detail: `${report.title} (${report.total} baris)` } }).catch(() => {});
      notify('success', `Laporan berhasil diunduh (${format.toUpperCase()}).`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal mengekspor laporan.');
    }
  };

  const handlePrint = () => {
    if (!report) return;
    openPrintPreview({
      kind: 'table',
      filename: `laporan-${report.type}-${new Date().toISOString().slice(0, 10)}.pdf`,
      title: report.title,
      subtitle: report.subtitle,
      columns: report.columns,
      rows: report.rows,
      showSignature: true,
      logSource: 'LAPORAN',
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 no-print">
        <div>
          <h1 className="font-display text-2xl font-bold">Laporan & Cetak</h1>
          <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">
            13 format laporan resmi siap pratinjau A4, cetak, PDF, dan Excel
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={!report} onClick={() => handleExport('xlsx')} className={btnSecondary}>
            <Download className="h-4 w-4" /> Excel
          </button>
          <button type="button" disabled={!report} onClick={() => handleExport('pdf')} className={btnSecondary}>
            <Download className="h-4 w-4" /> Download PDF
          </button>
          <button type="button" disabled={!report} onClick={handlePrint} className={btnSecondary}>
            <Printer className="h-4 w-4" /> Cetak A4
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start print:block">
        {/* Report list */}
        <aside className="lg:col-span-3 rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-2 space-y-0.5 no-print">
          {available.map((r, i) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setSelected(r.id)}
              className={`w-full text-left px-3 py-2 rounded-md text-xs transition-colors ${
                selected === r.id
                  ? 'bg-[#FEF2F2] dark:bg-[#2F1518] text-[#C81E2B] dark:text-[#FCA5A5] font-semibold'
                  : 'text-[#374151] dark:text-[#D1D5DB] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028]'
              }`}
            >
              <span className="font-mono opacity-60 mr-1.5">{String(i + 1).padStart(2, '0')}.</span>
              {r.label}
            </button>
          ))}
        </aside>

        {/* Preview pane */}
        <div className="lg:col-span-9 space-y-4 print:col-span-12">
          {(needsDesa || needsGender || needsRapat || needsDate) && (
            <div className="flex flex-wrap items-center gap-2.5 p-3.5 rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] no-print">
              {needsDesa && (
                <select disabled={!permissions.isAllRegions} value={desa} onChange={(e) => setDesa(e.target.value)} aria-label="Filter desa" className={`${inputClass} max-w-[200px]`}>
                  <option value="">Semua Desa / Kelurahan</option>
                  {OFFICIAL_VILLAGES.map((v) => <option key={v.kode} value={v.nama}>{v.nama}</option>)}
                </select>
              )}
              {needsGender && (
                <select value={gender} onChange={(e) => setGender(e.target.value)} aria-label="Filter gender" className={`${inputClass} max-w-[160px]`}>
                  <option value="">Semua Gender</option>
                  <option value="Laki-laki">Laki-laki</option>
                  <option value="Perempuan">Perempuan</option>
                </select>
              )}
              {needsRapat && (
                <select value={idRapat} onChange={(e) => setIdRapat(e.target.value)} aria-label="Filter rapat" className={`${inputClass} max-w-xs`}>
                  <option value="">Semua Rapat</option>
                  {rapatList.map((r) => <option key={r.idRapat} value={r.idRapat}>{r.tanggal} · {r.judulRapat}</option>)}
                </select>
              )}
              {needsDate && (
                <>
                  <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} aria-label="Dari tanggal" className="px-2.5 py-2 text-xs rounded-lg border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#1C2028]" />
                  <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} aria-label="Sampai tanggal" className="px-2.5 py-2 text-xs rounded-lg border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#1C2028]" />
                </>
              )}
            </div>
          )}

          {error && <ErrorBanner message={error} onRetry={load} />}

          <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-6 print-area">
            {loading || !report ? (
              <TableSkeleton rows={8} cols={6} />
            ) : (
              <>
                <OfficialLetterhead
                  title={report.title}
                  subtitle={`${report.subtitle} · ${report.total} baris · ${report.generatedAt}`}
                  customLogoUrl={customLogoUrl}
                />
                {report.rows.length === 0 ? (
                  <EmptyState title="Tidak ada data untuk laporan ini" description="Ubah filter atau tambahkan data terlebih dahulu." />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] border-b border-[#E4E7EC] dark:border-[#262B35] text-[#4B5563]">
                        <tr>
                          {report.columns.map((c) => (
                            <th key={c} className="px-3 py-2 font-semibold whitespace-nowrap">{c}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                        {report.rows.map((row, rIdx) => (
                          <tr key={rIdx}>
                            {row.map((cell, cIdx) => (
                              <td key={cIdx} className="px-3 py-2 whitespace-nowrap">{cell}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <div className="mt-8 hidden print:flex justify-end text-xs text-center">
                  <div className="w-56">
                    <p>Cikupa, {new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}</p>
                    <p className="mt-1 font-medium">DPC PSI Kecamatan Cikupa</p>
                    <div className="h-14" />
                    <p className="border-t border-[#111827] pt-1 font-medium">Ketua / Sekretaris DPC</p>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
