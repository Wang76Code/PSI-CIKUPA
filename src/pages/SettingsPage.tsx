import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Check,
  Copy,
  Database,
  Download,
  Loader2,
  Play,
  RefreshCw,
  Save,
  Upload,
} from 'lucide-react';
import type { AuditReport, BackupLogRecord, SettingRecord } from '../shared/schema';
import { apiRequest } from '../lib/api';
import { exportToJson } from '../lib/exporters';
import type { PageSharedProps } from '../lib/types';
import { PsiLogo } from '../components/PsiLogo';
import {
  EmptyState,
  ErrorBanner,
  TableSkeleton,
  btnPrimary,
  btnSecondary,
  inputClass,
  labelClass,
} from '../components/UiPrimitives';

export type SettingsTab = 'umum' | 'audit' | 'backup' | 'apps-script' | 'panduan';

export function SettingsPage({
  permissions,
  customLogoUrl,
  notify,
  confirm,
  onDataChanged,
  spreadsheetTitle,
  spreadsheetId,
  onChangeSpreadsheet,
  onUpdateCustomLogo,
  initialTab = 'umum',
}: PageSharedProps & {
  spreadsheetTitle: string;
  spreadsheetId: string;
  onChangeSpreadsheet: () => void;
  onUpdateCustomLogo: (dataUrl: string | null) => void;
  initialTab?: SettingsTab;
}) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [settings, setSettings] = useState<Record<string, string>>({
    nama_organisasi: 'Partai Solidaritas Indonesia (PSI)',
    nama_dpc: 'DPC Kecamatan Cikupa – Kabupaten Tangerang',
    alamat_sekretariat: 'Kecamatan Cikupa, Kabupaten Tangerang, Banten',
    prefix_id_anggota: 'PSI-CKP',
    sinkron_sheet_wilayah: 'YA',
    sinkron_data_dpc: 'YA',
  });
  const [audit, setAudit] = useState<AuditReport | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [fillMissingStatus, setFillMissingStatus] = useState(true);
  const [backfillIds, setBackfillIds] = useState(true);
  const [syncIdsBusy, setSyncIdsBusy] = useState(false);

  const [backupLogs, setBackupLogs] = useState<BackupLogRecord[]>([]);
  const [backupNote, setBackupNote] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);

  const [gasCode, setGasCode] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    apiRequest<{ items: SettingRecord[] }>('/settings')
      .then((res) => {
        if (res.items.length === 0) return;
        setSettings((prev) => {
          const next = { ...prev };
          for (const s of res.items) next[s.kunci] = s.nilai;
          return next;
        });
      })
      .catch(() => {});
  }, []);

  const runAudit = useCallback(() => {
    if (!permissions.canAuditMigrate) return;
    setAuditLoading(true);
    setError(null);
    apiRequest<AuditReport>('/audit')
      .then((res) => setAudit(res))
      .catch((err) => setError(err instanceof Error ? err.message : 'Gagal menjalankan audit.'))
      .finally(() => setAuditLoading(false));
  }, [permissions.canAuditMigrate]);

  useEffect(() => {
    if (tab === 'audit' && !audit && permissions.canAuditMigrate) runAudit();
    if (tab === 'backup' && permissions.canBackupRestore) {
      apiRequest<{ items: BackupLogRecord[] }>('/backup/logs').then((r) => setBackupLogs(r.items)).catch(() => {});
    }
    if (tab === 'apps-script' && !gasCode) {
      apiRequest<{ code: string }>('/apps-script').then((r) => setGasCode(r.code)).catch(() => {});
    }
  }, [tab, audit, gasCode, permissions.canAuditMigrate, permissions.canBackupRestore, runAudit]);

  const handleSaveSettings = (e: FormEvent) => {
    e.preventDefault();
    confirm({
      title: 'Simpan Pengaturan Aplikasi?',
      description: 'Perbarui parameter konfigurasi pada sheet PENGATURAN.',
      onConfirm: async () => {
        try {
          await apiRequest('/settings', {
            method: 'PUT',
            body: {
              updates: Object.entries(settings).map(([kunci, nilai]) => ({ kunci, nilai })),
            },
          });
          notify('success', 'Pengaturan tersimpan.');
          onDataChanged();
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.');
        }
      },
    });
  };

  const handleInitSupporting = () => {
    confirm({
      title: 'Buat 3 Sheet Pendukung Audit?',
      description: 'Akan membuat sheet RIWAYAT_JABATAN, RIWAYAT_PERUBAHAN, dan BACKUP_LOG jika belum ada. Sheet lama dan rumus tidak akan diubah.',
      confirmLabel: 'Buat Sheet Pendukung',
      onConfirm: async () => {
        try {
          const res = await apiRequest<{ created: string[] }>('/audit/init-supporting', { method: 'POST' });
          notify('success', res.created.length ? `Berhasil membuat: ${res.created.join(', ')}` : 'Semua sheet pendukung sudah tersedia.');
          onDataChanged();
          runAudit();
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal membuat sheet pendukung.');
        }
      },
    });
  };

  const handleMigrate = () => {
    confirm({
      title: 'Jalankan Migrasi Aman ke Sheet Master?',
      description:
        `Menyalin baris yang belum ada dari 14 sheet wilayah ke ANGGOTA dan dari DATA DPC CIKUPA ke PENGURUS_DPC.\nData yang sudah ada tidak akan dihapus, ditimpa, atau digandakan. Disarankan membuat backup terlebih dahulu.`,
      confirmLabel: 'Jalankan Migrasi',
      onConfirm: async () => {
        try {
          const res = await apiRequest<{ migratedAnggota: number; migratedDpc: number; skippedDuplicates: number; populatedDesa: number; backfilledIds: number }>('/audit/migrate', {
            method: 'POST',
            body: { fillMissingStatus, backfillIdsToVillageSheets: backfillIds },
          });
          notify(
            'success',
            `Migrasi selesai: ${res.migratedAnggota} anggota, ${res.migratedDpc} DPC, ${res.populatedDesa} desa${res.backfilledIds > 0 ? `, ${res.backfilledIds} ID diisikan balik` : ''}, ${res.skippedDuplicates} duplikat dilewati.`,
          );
          onDataChanged();
          runAudit();
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal menjalankan migrasi.');
        }
      },
    });
  };

  const handleSyncIds = () => {
    confirm({
      title: 'Sinkronkan & Isi ID Anggota Kosong?',
      description:
        'Akan mengisi sel ID Anggota yang masih kosong pada sheet ANGGOTA, 14 sheet wilayah, dan sheet pengurus secara otomatis (menyelaraskan data yang cocok dan membuat ID baru jika belum ada). ID yang sudah terisi maupun sel berisi rumus tidak akan ditimpa.',
      confirmLabel: 'Sinkronkan Sekarang',
      onConfirm: async () => {
        setSyncIdsBusy(true);
        try {
          const res = await apiRequest<{
            filledAnggota: number;
            filledVillage: number;
            filledPengurus: number;
            skippedFormula: number;
            missingHeaderSheets: string[];
          }>('/audit/sync-ids', { method: 'POST' });
          const totalFilled = res.filledAnggota + res.filledVillage + res.filledPengurus;
          notify(
            'success',
            totalFilled > 0
              ? `Berhasil mengisi ${totalFilled} ID Anggota (${res.filledAnggota} ANGGOTA, ${res.filledVillage} wilayah, ${res.filledPengurus} pengurus)${res.skippedFormula > 0 ? `; ${res.skippedFormula} sel rumus dilewati` : ''}.`
              : `Tidak ada sel ID Anggota kosong yang diperbarui${res.skippedFormula > 0 ? ` (${res.skippedFormula} sel rumus dilewati)` : ''}.`,
          );
          if (res.missingHeaderSheets.length > 0) {
            notify('info', `Sheet tanpa kolom header "ID Anggota": ${res.missingHeaderSheets.join(', ')}.`);
          }
          onDataChanged();
          runAudit();
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal menyinkronkan ID Anggota.');
        } finally {
          setSyncIdsBusy(false);
        }
      },
    });
  };

  const handleCreateBackup = () => {
    confirm({
      title: 'Buat & Unduh Backup Lengkap?',
      description: 'Membaca seluruh sheet di Google Spreadsheet saat ini, mengunduh file JSON cadangan, dan mencatatnya di BACKUP_LOG.',
      confirmLabel: 'Buat Backup',
      onConfirm: async () => {
        setBackupBusy(true);
        try {
          const res = await apiRequest<{ backup: { idBackup: string } }>('/backup/create', {
            method: 'POST',
            body: { catatan: backupNote },
          });
          exportToJson(`backup-psi-cikupa-${res.backup.idBackup}.json`, res.backup);
          notify('success', `Backup ${res.backup.idBackup} berhasil dibuat dan diunduh.`);
          setBackupNote('');
          apiRequest<{ items: BackupLogRecord[] }>('/backup/logs').then((r) => setBackupLogs(r.items)).catch(() => {});
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal membuat backup.');
        } finally {
          setBackupBusy(false);
        }
      },
    });
  };

  const handleRestoreFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as { sheets?: Record<string, unknown[][]> };
      if (!parsed?.sheets || typeof parsed.sheets !== 'object') {
        notify('error', 'Format file backup JSON tidak valid.');
        return;
      }
      const names = Object.keys(parsed.sheets).filter((s) => !['DASHBOARD', 'INPUT DATA ANGGOTA', 'LOG_AKTIVITAS'].includes(s.toUpperCase()));
      confirm({
        title: 'Pulihkan Database dari Backup?',
        description: `Akan menimpa ${names.length} sheet (${names.slice(0, 8).join(', ')}${names.length > 8 ? ', ...' : ''}) dari berkas ${file.name}.\nDASHBOARD, INPUT DATA ANGGOTA, dan LOG_AKTIVITAS dilindungi dari penimpaan.`,
        confirmLabel: 'Pulihkan Sekarang',
        destructive: true,
        onConfirm: async () => {
          setBackupBusy(true);
          try {
            const res = await apiRequest<{ restoredSheets: number; restoredRows: number }>('/backup/restore', {
              method: 'POST',
              body: { sheets: parsed.sheets, selectedSheets: names },
            });
            notify('success', `Restore selesai: ${res.restoredSheets} sheet (${res.restoredRows} baris) dipulihkan.`);
            onDataChanged();
          } catch (err) {
            notify('error', err instanceof Error ? err.message : 'Gagal memulihkan backup.');
          } finally {
            setBackupBusy(false);
          }
        },
      });
    } catch {
      notify('error', 'Gagal membaca file JSON.');
    }
  };

  const handleLogoUpload = (file: File | undefined) => {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      notify('error', 'Format logo harus PNG, JPG, atau WebP.');
      return;
    }
    if (file.size > 1_000_000) {
      notify('error', 'Ukuran logo maksimal 1 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onUpdateCustomLogo(reader.result);
        notify('success', 'Logo kustom berhasil diterapkan.');
      }
    };
    reader.readAsDataURL(file);
  };

  const copyGas = async () => {
    await navigator.clipboard.writeText(gasCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const downloadGas = () => {
    const blob = new Blob([gasCode], { type: 'text/javascript;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Code.gs';
    a.click();
    URL.revokeObjectURL(url);
  };

  const tabs: Array<{ key: SettingsTab; label: string; show: boolean }> = [
    { key: 'umum', label: 'Umum & Logo', show: true },
    { key: 'audit', label: 'Audit & Migrasi', show: permissions.canAuditMigrate },
    { key: 'backup', label: 'Backup & Restore', show: permissions.canBackupRestore },
    { key: 'apps-script', label: 'Google Apps Script', show: true },
    { key: 'panduan', label: 'Panduan Deployment', show: true },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold">Pengaturan & Administrasi</h1>
        <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] mt-0.5 truncate">
          Database aktif: {spreadsheetTitle} (<span className="font-mono text-xs">{spreadsheetId.slice(0, 14)}...</span>)
        </p>
      </div>

      <div className="flex items-center gap-1 p-1 rounded-lg bg-[#E4E7EC]/60 dark:bg-[#1C2028] w-fit max-w-full overflow-x-auto">
        {tabs.filter((t) => t.show).map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
              tab === t.key ? 'bg-white dark:bg-[#14171C] shadow-sm text-[#111827] dark:text-[#F3F4F6]' : 'text-[#4B5563] dark:text-[#9CA3AF]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && <ErrorBanner message={error} />}

      {/* Tab 1: Umum & Logo */}
      {tab === 'umum' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <form onSubmit={handleSaveSettings} className="lg:col-span-7 rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-6 space-y-4">
            <h2 className="font-display text-base font-semibold">Konfigurasi Organisasi</h2>
            <div className="space-y-3">
              <div>
                <label className={labelClass}>Nama Organisasi</label>
                <input type="text" disabled={!permissions.canManageSettings} value={settings.nama_organisasi} onChange={(e) => setSettings({ ...settings, nama_organisasi: e.target.value })} className={inputClass} />
              </div>
              <div>
                <label className={labelClass}>Nama DPC</label>
                <input type="text" disabled={!permissions.canManageSettings} value={settings.nama_dpc} onChange={(e) => setSettings({ ...settings, nama_dpc: e.target.value })} className={inputClass} />
              </div>
              <div>
                <label className={labelClass}>Alamat Sekretariat</label>
                <input type="text" disabled={!permissions.canManageSettings} value={settings.alamat_sekretariat} onChange={(e) => setSettings({ ...settings, alamat_sekretariat: e.target.value })} className={inputClass} />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelClass}>Prefix ID Anggota</label>
                  <input type="text" disabled={!permissions.canManageSettings} value={settings.prefix_id_anggota} onChange={(e) => setSettings({ ...settings, prefix_id_anggota: e.target.value.toUpperCase() })} className={`${inputClass} font-mono`} />
                </div>
                <div>
                  <label className={labelClass}>Sinkron ke 14 Sheet Wilayah</label>
                  <select disabled={!permissions.canManageSettings} value={settings.sinkron_sheet_wilayah} onChange={(e) => setSettings({ ...settings, sinkron_sheet_wilayah: e.target.value })} className={inputClass}>
                    <option value="YA">YA (Aktif)</option>
                    <option value="TIDAK">TIDAK (Hanya ANGGOTA)</option>
                  </select>
                </div>
              </div>
            </div>
            {permissions.canManageSettings && (
              <div className="pt-2">
                <button type="submit" className={btnPrimary}><Save className="h-4 w-4" /> Simpan Pengaturan</button>
              </div>
            )}
          </form>

          <div className="lg:col-span-5 space-y-4">
            <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-6 space-y-4">
              <h2 className="font-display text-base font-semibold">Logo Organisasi</h2>
              <div className="flex justify-center py-4 rounded-lg bg-[#F8F9FA] dark:bg-[#1C2028] border border-[#E4E7EC] dark:border-[#262B35]">
                <PsiLogo variant="full" customLogoUrl={customLogoUrl} />
              </div>
              <div className="flex flex-wrap gap-2">
                <label className={`${btnSecondary} cursor-pointer`}>
                  <Upload className="h-4 w-4" /> Unggah PNG/JPG
                  <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => handleLogoUpload(e.target.files?.[0])} />
                </label>
                {customLogoUrl && (
                  <button type="button" onClick={() => { onUpdateCustomLogo(null); notify('info', 'Logo dikembalikan ke bawaan.'); }} className={btnSecondary}>
                    Reset Bawaan
                  </button>
                )}
              </div>
            </div>

            <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-6 space-y-3">
              <h2 className="font-display text-base font-semibold">Koneksi Google Sheets</h2>
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-[#111827] dark:text-[#F3F4F6] break-words">{spreadsheetTitle}</p>
                <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">Terhubung otomatis dari Google Drive tanpa perlu tautan.</p>
              </div>
              <button type="button" onClick={onChangeSpreadsheet} className={btnSecondary}>
                <Database className="h-4 w-4" /> Ganti Spreadsheet Database
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Live Audit & Migration */}
      {tab === 'audit' && permissions.canAuditMigrate && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#6B7280]">{audit ? `Terakhir diaudit: ${audit.auditedAt}` : 'Menjalankan audit langsung ke Google Sheets...'}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={runAudit} disabled={auditLoading} className={btnSecondary}>
                <RefreshCw className={`h-4 w-4 ${auditLoading ? 'animate-spin' : ''}`} /> Audit Ulang
              </button>
              {permissions.canManageSettings && audit && audit.missingSupportingSheets.length > 0 && (
                <button type="button" onClick={handleInitSupporting} className={btnSecondary}>
                  Buat Sheet Pendukung ({audit.missingSupportingSheets.length})
                </button>
              )}
            </div>
          </div>

          {auditLoading && !audit ? (
            <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C]"><TableSkeleton rows={10} cols={6} /></div>
          ) : audit && (
            <>
              {audit.anomalies.length > 0 && (
                <div className="rounded-lg border border-[#FCD34D] dark:border-[#854D0E] bg-[#FFFBEB] dark:bg-[#2A1F0B] p-4 space-y-1.5 text-xs text-[#92400E] dark:text-[#FDE68A]">
                  <p className="font-semibold">Temuan Audit ({audit.anomalies.length})</p>
                  <ul className="list-disc pl-5 space-y-1">
                    {audit.anomalies.map((a, i) => <li key={i}>{a}</li>)}
                  </ul>
                </div>
              )}

              {permissions.canManageSettings && (audit.unmigratedVillageRows > 0 || audit.unmigratedDpcRows > 0) && (
                <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-5 space-y-3">
                  <h2 className="font-display text-sm font-semibold">Migrasi Aman ke Sheet Master</h2>
                  <p className="text-xs text-[#4B5563] dark:text-[#9CA3AF]">
                    Ditemukan <strong>{audit.unmigratedVillageRows}</strong> baris anggota di sheet wilayah dan <strong>{audit.unmigratedDpcRows}</strong> baris pengurus di DATA DPC CIKUPA yang belum ada di sheet master.
                  </p>
                  <div className="space-y-1.5 text-xs">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={fillMissingStatus} onChange={(e) => setFillMissingStatus(e.target.checked)} className="accent-[#C81E2B]" />
                      Isi otomatis kolom status yang kosong menjadi "Belum Verifikasi"
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={backfillIds} onChange={(e) => setBackfillIds(e.target.checked)} className="accent-[#C81E2B]" />
                      Tuliskan balik ID Anggota otomatis ke baris sheet wilayah yang belum memiliki ID
                    </label>
                  </div>
                  <button type="button" onClick={handleMigrate} className={btnPrimary}>
                    <Play className="h-4 w-4" /> Jalankan Migrasi Aman
                  </button>
                </div>
              )}

              {permissions.canManageSettings && (() => {
                const blankMaster = audit.blankMasterIdCount ?? 0;
                const blankVillage = audit.blankVillageIdCount ?? 0;
                const blankPengurus = audit.blankPengurusIdCount ?? 0;
                const totalBlankIds = blankMaster + blankVillage + blankPengurus;
                const missingHeaders = audit.sheetsMissingIdHeader ?? [];
                if (totalBlankIds === 0 && missingHeaders.length === 0) return null;
                return (
                  <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-5 space-y-3">
                    <h2 className="font-display text-sm font-semibold">Sinkronisasi ID Anggota Kosong</h2>
                    {totalBlankIds > 0 && (
                      <p className="text-xs text-[#4B5563] dark:text-[#9CA3AF]">
                        Ditemukan <strong>{totalBlankIds}</strong> baris tanpa ID Anggota di spreadsheet (<strong>{blankMaster}</strong> ANGGOTA, <strong>{blankVillage}</strong> sheet wilayah, <strong>{blankPengurus}</strong> pengurus).
                      </p>
                    )}
                    {missingHeaders.length > 0 && (
                      <p className="text-xs text-[#92400E] dark:text-[#FDE68A]">
                        Sheet berikut belum memiliki kolom header "ID Anggota": <span className="font-mono">{missingHeaders.join(', ')}</span>.
                      </p>
                    )}
                    {totalBlankIds > 0 && (
                      <button type="button" disabled={syncIdsBusy} onClick={handleSyncIds} className={btnSecondary}>
                        {syncIdsBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                        Sinkronkan & Isi ID Anggota Kosong
                      </button>
                    )}
                  </div>
                );
              })()}

              <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] border-b border-[#E4E7EC] dark:border-[#262B35] text-[#4B5563]">
                      <tr>
                        <th className="px-4 py-2.5">Nama Sheet</th>
                        <th className="px-4 py-2.5">Kategori</th>
                        <th className="px-4 py-2.5">Status</th>
                        <th className="px-4 py-2.5 text-right">Baris Header</th>
                        <th className="px-4 py-2.5 text-right">Jumlah Data</th>
                        <th className="px-4 py-2.5 text-right">Formula</th>
                        <th className="px-4 py-2.5">Catatan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                      {audit.sheets.map((s) => (
                        <tr key={s.name}>
                          <td className="px-4 py-2 font-mono font-medium whitespace-nowrap">{s.name}</td>
                          <td className="px-4 py-2 capitalize">{s.category}</td>
                          <td className="px-4 py-2 whitespace-nowrap">
                            <span className={s.status === 'terisi' ? 'text-[#15803D] font-medium' : s.status === 'kosong' ? 'text-[#B45309] font-medium' : s.status === 'tidak_ada' ? 'text-[#B91C1C] font-medium' : 'text-[#6B7280]'}>
                              {s.status === 'terisi' ? 'Terisi' : s.status === 'kosong' ? 'Kosong' : s.status === 'tidak_ada' ? 'Tidak Ada' : 'Referensi'}
                            </span>
                          </td>
                          <td className="px-4 py-2 text-right font-mono">{s.headerRow || '—'}</td>
                          <td className="px-4 py-2 text-right font-mono font-semibold">{s.rowCount}</td>
                          <td className="px-4 py-2 text-right font-mono">{s.formulaCount > 0 ? s.formulaCount : '—'}</td>
                          <td className="px-4 py-2 text-[#6B7280]">{s.notes}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Tab 3: Backup & Restore */}
      {tab === 'backup' && permissions.canBackupRestore && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-5 space-y-3">
              <h2 className="font-display text-base font-semibold">Buat Backup Lengkap (JSON)</h2>
              <p className="text-xs text-[#6B7280]">Mengunduh salinan seluruh sheet ke perangkat Anda dan mencatat entri di BACKUP_LOG.</p>
              <input type="text" value={backupNote} onChange={(e) => setBackupNote(e.target.value)} placeholder="Catatan backup (opsional, mis. Sebelum migrasi)" className={inputClass} />
              <button type="button" disabled={backupBusy} onClick={handleCreateBackup} className={btnPrimary}>
                {backupBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Buat & Unduh Backup
              </button>
            </div>

            <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-5 space-y-3">
              <h2 className="font-display text-base font-semibold">Pulihkan dari Backup</h2>
              <p className="text-xs text-[#6B7280]">Unggah file JSON hasil backup aplikasi. Sheet DASHBOARD, INPUT DATA ANGGOTA, dan LOG_AKTIVITAS otomatis dilindungi.</p>
              <label className={`${btnSecondary} inline-flex cursor-pointer`}>
                <Upload className="h-4 w-4" /> Pilih File Backup (.json)
                <input type="file" accept=".json,application/json" className="hidden" onChange={(e) => handleRestoreFile(e.target.files?.[0])} />
              </label>
            </div>
          </div>

          <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E4E7EC] dark:border-[#262B35]">
              <h3 className="text-xs font-semibold">Riwayat Backup (BACKUP_LOG)</h3>
            </div>
            {backupLogs.length === 0 ? (
              <EmptyState title="Belum ada riwayat backup" description="Buat backup pertama Anda sebelum melakukan migrasi atau perubahan massal." />
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] border-b border-[#E4E7EC] dark:border-[#262B35]">
                  <tr>
                    <th className="px-4 py-2">ID Backup</th>
                    <th className="px-4 py-2">Waktu</th>
                    <th className="px-4 py-2">Oleh</th>
                    <th className="px-4 py-2 text-right">Sheet</th>
                    <th className="px-4 py-2 text-right">Baris</th>
                    <th className="px-4 py-2">Catatan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                  {backupLogs.map((b) => (
                    <tr key={b.idBackup + b.timestamp}>
                      <td className="px-4 py-2 font-mono">{b.idBackup}</td>
                      <td className="px-4 py-2 font-mono text-[#6B7280]">{b.timestamp}</td>
                      <td className="px-4 py-2 font-mono">{b.dibuatOleh}</td>
                      <td className="px-4 py-2 text-right font-mono">{b.jumlahSheet}</td>
                      <td className="px-4 py-2 text-right font-mono">{b.totalRecord}</td>
                      <td className="px-4 py-2">{b.catatan}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* Tab 4: Google Apps Script */}
      {tab === 'apps-script' && (
        <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E4E7EC] dark:border-[#262B35] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold">Google Apps Script REST API (Code.gs)</h2>
              <p className="text-xs text-[#6B7280]">Dilengkapi LockService, hashing sandi bergaram, pembatasan login, RBAC, dan penyamaran NIK.</p>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={copyGas} className={btnSecondary}>
                {copied ? <Check className="h-4 w-4 text-[#15803D]" /> : <Copy className="h-4 w-4" />}
                {copied ? 'Disalin' : 'Salin Kode'}
              </button>
              <button type="button" onClick={downloadGas} className={btnPrimary}>
                <Download className="h-4 w-4" /> Unduh Code.gs
              </button>
            </div>
          </div>
          <pre className="p-4 text-[11px] font-mono overflow-x-auto max-h-[540px] bg-[#0D0F12] text-[#E5E7EB] leading-relaxed">
            {gasCode || 'Memuat kode...'}
          </pre>
        </div>
      )}

      {/* Tab 5: Panduan Deployment */}
      {tab === 'panduan' && (
        <article className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-6 space-y-5 max-w-4xl text-sm leading-relaxed">
          <h2 className="font-display text-lg font-bold">Panduan Deployment & Operasional (Tahap 7)</h2>
          <ol className="list-decimal pl-5 space-y-3 text-[#374151] dark:text-[#D1D5DB]">
            <li><strong>Siapkan Google Sheets Database:</strong> Unggah berkas Excel asli ke Google Drive, lalu buka dengan Google Sheets dan pilih <em>File → Simpan sebagai Google Sheets</em> agar seluruh 27 sheet, data, dan rumus tetap utuh. Pastikan status berbagi tetap <strong>Dibatasi (Privat)</strong> dan hanya akun Google pengurus berwenang yang diberi akses Editor.</li>
            <li><strong>Hubungkan Spreadsheet ke Aplikasi:</strong> Masuk dengan akun Google Anda — aplikasi akan menemukan dan menghubungkan spreadsheet database PSI DPC Cikupa di Google Drive secara otomatis tanpa perlu menempelkan tautan (atau pilih langsung dari daftar jika tersedia lebih dari satu salinan).</li>
            <li><strong>Buat Akun Super Admin Pertama:</strong> Saat sheet <code className="font-mono text-xs">USERS</code> masih kosong, selesaikan formulir pembuatan Super Admin di layar login. Untuk lingkungan produksi, disarankan juga mengisi <code className="font-mono text-xs">SUPER_ADMIN_USERNAME</code> dan <code className="font-mono text-xs">SUPER_ADMIN_PASSWORD</code> di <em>Settings → Secrets</em> sebelum membagikan aplikasi.</li>
            <li><strong>Backup, Audit & Migrasi Awal:</strong> Buka <em>Pengaturan → Backup & Restore</em> untuk mengunduh cadangan pertama. Lalu buka <em>Audit & Migrasi</em> untuk memeriksa seluruh sheet, membuat 3 sheet pendukung (<code className="font-mono text-xs">RIWAYAT_JABATAN</code>, <code className="font-mono text-xs">RIWAYAT_PERUBAHAN</code>, <code className="font-mono text-xs">BACKUP_LOG</code>), dan menjalankan migrasi aman dari 14 sheet wilayah ke <code className="font-mono text-xs">ANGGOTA</code>.</li>
            <li><strong>Pemasangan Google Apps Script (Opsional / Mandiri):</strong> Di Google Sheets pilih <em>Extensions → Apps Script</em>, tempel kode dari tab <strong>Google Apps Script</strong>, tambahkan Script Properties <code className="font-mono text-xs">SPREADSHEET_ID</code>, <code className="font-mono text-xs">INITIAL_ADMIN_USERNAME</code>, dan <code className="font-mono text-xs">INITIAL_ADMIN_PASSWORD</code>, jalankan <code className="font-mono text-xs">setupInitialSuperAdmin()</code> sekali, lalu pilih <em>Deploy → New deployment → Web app</em> (Execute as: Me).</li>
            <li><strong>Kelola Akun Staf:</strong> Buat akun per pengurus di menu <strong>Pengguna</strong> sesuai peran minimum (<code className="font-mono text-xs">ADMIN DPC</code>, <code className="font-mono text-xs">ADMIN DPRt</code> dengan desa spesifik, <code className="font-mono text-xs">OPERATOR</code>, atau <code className="font-mono text-xs">VIEWER</code>). NIK otomatis disamarkan untuk peran non-admin DPC/Super Admin.</li>
            <li><strong>Catatan Keterbatasan Google Sheets & Solusi:</strong> Google Sheets memiliki batas kuota ~60 pembacaan/menit per pengguna dan tidak mendukung transaksi relasional penuh. Aplikasi ini menanganinya dengan pembacaan massal (batch), cache singkat 15 detik, antrean penguncian tulis di server, deteksi konflik sunting bersamaan (HTTP 409), penulisan mode RAW agar NIK 16 digit & nomor HP tidak berubah format, serta backup JSON berkala. Jika jumlah kader melampaui ~50.000 baris di masa depan, disarankan migrasi ke database relasional (PostgreSQL / Cloud SQL).</li>
          </ol>
        </article>
      )}
    </div>
  );
}
