import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DocumentSnapshot } from 'firebase/firestore';
import { CheckCircle2, Download, Loader2, Printer } from 'lucide-react';
import { AUDIT_MODULES, CURRENT_ELECTION_SCHEMA_VERSION } from '../shared/electionSchema';
import type {
  ElectionAuditLogDoc,
  ElectionPeriodDoc,
  ElectionPermissions,
  ElectionUserDoc,
  SchemaMigrationDoc,
} from '../shared/electionSchema';
import {
  buildElectionMasterBackup,
  formatUserFriendlyFirestoreError,
  listElectionAuditLogs,
  listMigrations,
  listPeriods,
  recordInitialMigration,
} from '../lib/firestoreClient';
import { exportToExcel, exportToJson } from '../lib/exporters';
import type { PageSharedProps } from '../lib/types';
import {
  CursorPagination,
  EmptyState,
  ErrorBanner,
  StatusText,
  TableSkeleton,
  btnPrimary,
  btnSecondary,
  inputClass,
} from '../components/UiPrimitives';

const FS_NOTE = 'Perubahan ini akan langsung disimpan ke database Pemilu (Firestore).';

interface AuditPemiluProps extends PageSharedProps {
  electionUser: ElectionUserDoc;
  electionPermissions: ElectionPermissions;
}

function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

export function AuditPemiluPage({
  electionUser,
  electionPermissions: perms,
  refreshKey,
  notify,
  confirm,
  openPrintPreview,
}: AuditPemiluProps) {
  const [tab, setTab] = useState<'logs' | 'schema'>('logs');
  const [moduleFilter, setModuleFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [logs, setLogs] = useState<ElectionAuditLogDoc[]>([]);
  const [pageIdx, setPageIdx] = useState(0);
  const [cursors, setCursors] = useState<Array<DocumentSnapshot | null>>([null]);
  const [hasMore, setHasMore] = useState(false);

  const [migrations, setMigrations] = useState<SchemaMigrationDoc[]>([]);
  const [periods, setPeriods] = useState<ElectionPeriodDoc[]>([]);
  const [backupPeriodId, setBackupPeriodId] = useState('');
  const [backingUp, setBackingUp] = useState(false);

  const loadLogs = useCallback(async (idx: number, cursor: DocumentSnapshot | null) => {
    setLoading(true);
    setError(null);
    try {
      const page = await listElectionAuditLogs(30, cursor);
      setLogs(page.items);
      setHasMore(page.hasMore);
      setPageIdx(idx);
      setCursors((prev) => {
        const next = [...prev];
        next[idx + 1] = page.lastDoc;
        return next;
      });
    } catch (err) {
      setError(formatUserFriendlyFirestoreError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadSchema = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [migs, pds] = await Promise.all([listMigrations(), listPeriods()]);
      setMigrations(migs);
      setPeriods(pds);
      setBackupPeriodId((prev) => prev || pds.find((p) => p.status === 'Aktif')?.id || pds[0]?.id || '');
    } catch (err) {
      setError(formatUserFriendlyFirestoreError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'logs') void loadLogs(0, null);
    else void loadSchema();
  }, [tab, refreshKey, loadLogs, loadSchema]);

  const filteredLogs = useMemo(
    () => (moduleFilter === 'ALL' ? logs : logs.filter((l) => l.modul === moduleFilter)),
    [logs, moduleFilter],
  );

  const hasCurrentMigration = migrations.some((m) => m.version === CURRENT_ELECTION_SCHEMA_VERSION && m.status === 'Terpasang');

  const handleRecordMigration = () => {
    confirm({
      title: `Catat Migrasi Skema ${CURRENT_ELECTION_SCHEMA_VERSION}?`,
      description: 'Mencatat versi skema Gelombang 1 pada koleksi schema_migrations lengkap dengan catatan rollback aman. Data Google Sheets lama tidak diubah.',
      confirmLabel: 'Catat Migrasi',
      footerNote: FS_NOTE,
      onConfirm: async () => {
        try {
          await recordInitialMigration(electionUser);
          await loadSchema();
          notify('success', `Migrasi ${CURRENT_ELECTION_SCHEMA_VERSION} tercatat.`);
        } catch (err) {
          notify('error', formatUserFriendlyFirestoreError(err));
        }
      },
    });
  };

  const handleBackup = () => {
    const periodName = periods.find((p) => p.id === backupPeriodId)?.nama || 'Semua Periode';
    confirm({
      title: 'Unduh Backup Snapshot JSON?',
      description: `Mengunduh salinan Master Pemilu (${periodName}) untuk arsip dan keselamatan rollback. Aktivitas ini dicatat pada Log Audit Pemilu.`,
      confirmLabel: 'Unduh Backup',
      footerNote: FS_NOTE,
      onConfirm: async () => {
        setBackingUp(true);
        try {
          const payload = await buildElectionMasterBackup(electionUser, backupPeriodId);
          const stamp = new Date().toISOString().slice(0, 10);
          exportToJson(`backup-master-pemilu-${stamp}.json`, payload);
          notify('success', 'Backup snapshot JSON berhasil diunduh.');
        } catch (err) {
          notify('error', formatUserFriendlyFirestoreError(err));
        } finally {
          setBackingUp(false);
        }
      },
    });
  };

  const handleExportLogs = async (mode: 'excel' | 'print') => {
    const cols = ['Waktu', 'Email Pengguna', 'Peran', 'Modul', 'Aksi', 'Target', 'Ringkasan'];
    const rows = filteredLogs.map((l) => [formatDateTime(l.createdAt), l.actorEmail, l.actorRole, l.modul, l.aksi, l.targetId || '—', l.ringkasan]);
    if (mode === 'excel') {
      await exportToExcel({
        filename: `audit-pemilu-${new Date().toISOString().slice(0, 10)}.xlsx`,
        sheetName: 'Audit Pemilu',
        title: 'Log Audit Modul Pemilu (DATA INTERNAL)',
        columns: cols,
        rows,
      });
      notify('success', 'Excel log audit diunduh.');
    } else {
      openPrintPreview({
        kind: 'table',
        filename: 'audit-pemilu',
        title: 'Log Audit Modul Pemilu',
        subtitle: `DATA INTERNAL · Halaman ${pageIdx + 1} (${filteredLogs.length} baris)`,
        orientation: 'landscape',
        columns: cols,
        rows,
        signatureRole: 'Auditor / Administrator',
      });
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-xl sm:text-2xl font-bold text-[#111827] dark:text-[#F3F4F6] tracking-tight">
          Audit &amp; Skema Pemilu
        </h1>
        <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">
          Jejak audit perubahan (append-only, tidak dapat diubah atau dihapus), riwayat migrasi skema, dan backup snapshot Master Pemilu.
        </p>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => (tab === 'logs' ? void loadLogs(0, null) : void loadSchema())} />}

      <div className="inline-flex rounded-lg border border-[#E4E7EC] dark:border-[#262B35] p-0.5 bg-[#F8F9FA] dark:bg-[#1C2028]">
        <button
          type="button"
          onClick={() => setTab('logs')}
          className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
            tab === 'logs' ? 'bg-white dark:bg-[#14171C] text-[#111827] dark:text-[#F3F4F6] shadow-xs' : 'text-[#4B5563] dark:text-[#9CA3AF]'
          }`}
        >
          Log Audit Pemilu
        </button>
        <button
          type="button"
          onClick={() => setTab('schema')}
          className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
            tab === 'schema' ? 'bg-white dark:bg-[#14171C] text-[#111827] dark:text-[#F3F4F6] shadow-xs' : 'text-[#4B5563] dark:text-[#9CA3AF]'
          }`}
        >
          Skema &amp; Backup
        </button>
      </div>

      {tab === 'logs' ? (
        <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E4E7EC] dark:border-[#262B35] flex flex-wrap items-center justify-between gap-2">
            <select value={moduleFilter} onChange={(e) => setModuleFilter(e.target.value)} aria-label="Filter modul" className={`${inputClass} w-44 py-1.5 text-xs`}>
              <option value="ALL">Semua Modul</option>
              {AUDIT_MODULES.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
            <div className="flex items-center gap-2">
              <button type="button" disabled={filteredLogs.length === 0} onClick={() => void handleExportLogs('excel')} className={`${btnSecondary} text-xs py-1.5 px-3`}>
                <Download className="h-3.5 w-3.5" />
                Excel
              </button>
              <button type="button" disabled={filteredLogs.length === 0} onClick={() => void handleExportLogs('print')} className={`${btnSecondary} text-xs py-1.5 px-3`}>
                <Printer className="h-3.5 w-3.5" />
                Cetak A4
              </button>
            </div>
          </div>

          {loading ? (
            <TableSkeleton rows={6} cols={6} />
          ) : filteredLogs.length === 0 ? (
            <EmptyState title="Belum tersedia" description="Belum ada catatan log audit pada halaman/filter ini." />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-xs text-[#4B5563] dark:text-[#9CA3AF] border-b border-[#E4E7EC] dark:border-[#262B35]">
                    <tr>
                      <th className="px-4 py-2.5 text-left font-medium">Waktu</th>
                      <th className="px-4 py-2.5 text-left font-medium">Pengguna</th>
                      <th className="px-4 py-2.5 text-left font-medium">Modul · Aksi</th>
                      <th className="px-4 py-2.5 text-left font-medium">Ringkasan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                    {filteredLogs.map((l) => (
                      <tr key={l.id} className="hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028]/60">
                        <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap text-[#4B5563] dark:text-[#9CA3AF] tabular-nums">
                          {formatDateTime(l.createdAt)}
                        </td>
                        <td className="px-4 py-2.5">
                          <p className="font-mono text-xs text-[#111827] dark:text-[#F3F4F6]">{l.actorEmail}</p>
                          <p className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">{l.actorRole}</p>
                        </td>
                        <td className="px-4 py-2.5 text-xs whitespace-nowrap">
                          <span className="font-semibold text-[#111827] dark:text-[#F3F4F6]">{l.modul}</span>
                          <span className="text-[#6B7280] dark:text-[#9CA3AF]"> · {l.aksi}</span>
                        </td>
                        <td className="px-4 py-2.5 text-xs text-[#374151] dark:text-[#D1D5DB]">{l.ringkasan}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <CursorPagination
                pageIndex={pageIdx}
                itemCount={logs.length}
                pageSize={30}
                hasMore={hasMore}
                loading={loading}
                onPrev={() => void loadLogs(Math.max(0, pageIdx - 1), cursors[Math.max(0, pageIdx - 1)] ?? null)}
                onNext={() => void loadLogs(pageIdx + 1, cursors[pageIdx + 1] ?? null)}
              />
            </>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E4E7EC] dark:border-[#262B35] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">Riwayat Migrasi Skema</h2>
                <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">Versi aktif aplikasi: <span className="font-mono">{CURRENT_ELECTION_SCHEMA_VERSION}</span></p>
              </div>
              {perms.canManageMigrations && !hasCurrentMigration && (
                <button type="button" onClick={handleRecordMigration} className={`${btnPrimary} text-xs py-1.5 px-3`}>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Catat Migrasi v1
                </button>
              )}
            </div>
            {loading ? (
              <TableSkeleton rows={3} cols={4} />
            ) : migrations.length === 0 ? (
              <EmptyState
                title="Belum tercatat"
                description="Klik Catat Migrasi v1 untuk menyimpan riwayat skema awal beserta catatan rollback."
              />
            ) : (
              <div className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                {migrations.map((m) => (
                  <div key={m.id} className="p-4 space-y-1.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold text-[#111827] dark:text-[#F3F4F6]">
                        <span className="font-mono mr-2">{m.version}</span>
                        {m.name}
                      </p>
                      <StatusText status={m.status} />
                    </div>
                    <p className="text-[#4B5563] dark:text-[#D1D5DB] leading-relaxed">{m.description}</p>
                    <p className="text-[#6B7280] dark:text-[#9CA3AF] leading-relaxed">
                      <strong>Catatan rollback:</strong> {m.rollbackNotes}
                    </p>
                    <p className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF] font-mono">
                      {m.appliedByEmail} · {formatDateTime(m.updatedAt || m.createdAt)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-5 rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-5 space-y-4 self-start">
            <div>
              <h2 className="text-sm font-semibold">Backup Snapshot Master Pemilu</h2>
              <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] mt-1 leading-relaxed">
                Unduh salinan JSON berisi periode, wilayah, dapil, TPS, partai, caleg, dan riwayat migrasi sebagai cadangan sebelum perubahan besar. Data organisasi di Google Sheets tetap terpisah dan tidak tersentuh.
              </p>
            </div>
            <div>
              <label htmlFor="backup-period" className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1">
                Periode Pemilu
              </label>
              <select
                id="backup-period"
                value={backupPeriodId}
                onChange={(e) => setBackupPeriodId(e.target.value)}
                className={inputClass}
              >
                <option value="">Hanya daftar periode &amp; migrasi</option>
                {periods.map((p) => <option key={p.id} value={p.id}>{p.nama} ({p.tahun})</option>)}
              </select>
            </div>
            <button
              type="button"
              disabled={!perms.canExportBackup || backingUp}
              onClick={handleBackup}
              className={`${btnSecondary} w-full`}
            >
              {backingUp ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              Unduh Backup JSON (Data Internal)
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
