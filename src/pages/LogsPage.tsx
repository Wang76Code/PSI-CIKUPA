import { useCallback, useEffect, useState } from 'react';
import { Download, Printer, Search } from 'lucide-react';
import type { LogRecord } from '../shared/schema';
import { apiRequest } from '../lib/api';
import { exportToCsv, exportToPdf } from '../lib/exporters';
import type { PageSharedProps } from '../lib/types';
import { EmptyState, ErrorBanner, Pagination, TableSkeleton, btnSecondary, inputClass } from '../components/UiPrimitives';

export function LogsPage({ permissions, refreshKey, customLogoUrl, notify, openPrintPreview }: PageSharedProps) {
  const [items, setItems] = useState<LogRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [aksi, setAksi] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    apiRequest<{ items: LogRecord[]; total: number; totalPages: number }>('/logs', {
      query: { q, aksi, page, pageSize: 30 },
    })
      .then((res) => {
        setItems(res.items);
        setTotal(res.total);
        setTotalPages(res.totalPages);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Gagal memuat log aktivitas.'))
      .finally(() => setLoading(false));
  }, [q, aksi, page]);

  useEffect(() => {
    if (!permissions.canViewLogs) return;
    const t = setTimeout(load, 180);
    return () => clearTimeout(t);
  }, [load, refreshKey, permissions.canViewLogs]);

  if (!permissions.canViewLogs) {
    return <ErrorBanner message="Peran Anda tidak diizinkan melihat log aktivitas." />;
  }

  const buildTableSpec = () => ({
    kind: 'table' as const,
    filename: `log-aktivitas-psi-cikupa-${new Date().toISOString().slice(0, 10)}.pdf`,
    title: 'Log Aktivitas Pengguna',
    subtitle: `Halaman ${page} dari ${totalPages} · ${items.length} baris ditampilkan (total ${total} log)${aksi ? ` · Aksi: ${aksi}` : ''}`,
    columns: ['No', 'Timestamp', 'User', 'Aksi', 'Sumber', 'Keterangan'],
    rows: items.map((l, i) => [(page - 1) * 30 + i + 1, l.timestamp, l.user, l.aksi, l.sumber, l.keterangan]),
    orientation: 'landscape' as const,
    showSignature: false,
    logSource: 'LOG_AKTIVITAS',
  });

  const handleDownloadPdf = async () => {
    try {
      const spec = buildTableSpec();
      await exportToPdf({ ...spec, customLogoUrl });
      apiRequest('/logs/export', { method: 'POST', body: { sumber: 'LOG_AKTIVITAS', format: 'pdf', detail: `${items.length} baris` } }).catch(() => {});
      notify('success', 'Log aktivitas PDF berhasil diunduh.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal membuat file PDF log.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 no-print">
        <div>
          <h1 className="font-display text-2xl font-bold">Log Aktivitas</h1>
          <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">
            Jejak audit otomatis dari sheet LOG_AKTIVITAS (bersifat baca-saja, tidak dapat diubah atau dihapus)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => exportToCsv({ filename: `log-aktivitas-${new Date().toISOString().slice(0, 10)}.csv`, columns: ['Timestamp', 'User', 'Aksi', 'Sumber', 'Keterangan'], rows: items.map((l) => [l.timestamp, l.user, l.aksi, l.sumber, l.keterangan]) })}
            className={btnSecondary}
          >
            <Download className="h-4 w-4" /> CSV
          </button>
          <button type="button" onClick={handleDownloadPdf} className={btnSecondary}>
            <Download className="h-4 w-4" /> PDF
          </button>
          <button type="button" onClick={() => openPrintPreview(buildTableSpec())} className={btnSecondary}>
            <Printer className="h-4 w-4" /> Cetak A4
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="h-4 w-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Cari user, modul, keterangan..." className={`${inputClass} pl-9`} />
        </div>
        <select value={aksi} onChange={(e) => { setAksi(e.target.value); setPage(1); }} aria-label="Filter aksi" className="px-3 py-2 text-sm rounded-lg border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#1C2028]">
          <option value="">Semua Aksi</option>
          {['LOGIN', 'LOGIN_GAGAL', 'LOGOUT', 'TAMBAH', 'UBAH', 'HAPUS', 'ARSIP', 'PULIHKAN', 'IMPORT', 'EXPORT', 'PERUBAHAN_JABATAN', 'PERUBAHAN_STATUS', 'UBAH_PENGATURAN', 'MIGRASI', 'BACKUP', 'RESTORE'].map((a) => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}

      <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden">
        {loading ? (
          <TableSkeleton rows={8} cols={5} />
        ) : items.length === 0 ? (
          <EmptyState title="Belum ada log aktivitas" description="Aktivitas pengguna akan tampil di sini." />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] border-b border-[#E4E7EC] dark:border-[#262B35] text-[#4B5563]">
                  <tr>
                    <th className="px-4 py-2.5">Timestamp</th>
                    <th className="px-4 py-2.5">User</th>
                    <th className="px-4 py-2.5">Aksi</th>
                    <th className="px-4 py-2.5">Sumber</th>
                    <th className="px-4 py-2.5">Keterangan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                  {items.map((l, i) => (
                    <tr key={`${l.timestamp}-${i}`}>
                      <td className="px-4 py-2 font-mono text-[#6B7280] whitespace-nowrap">{l.timestamp}</td>
                      <td className="px-4 py-2 font-mono font-medium whitespace-nowrap">{l.user}</td>
                      <td className="px-4 py-2 font-semibold whitespace-nowrap">{l.aksi}</td>
                      <td className="px-4 py-2 whitespace-nowrap">{l.sumber}</td>
                      <td className="px-4 py-2">{l.keterangan}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} totalPages={totalPages} total={total} pageSize={30} onPageChange={setPage} />
          </>
        )}
      </div>
    </div>
  );
}
