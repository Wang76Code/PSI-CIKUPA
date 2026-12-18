import { useState } from 'react';
import { CheckCircle2, Download, FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import {
  SHEET_HEADERS,
  VILLAGE_SHEET_NAMES,
  normalizeGender,
  normalizeKey,
  normalizeMemberId,
  normalizeMemberStatus,
  normalizeVillageName,
  toIsoDate,
  validateMemberId,
} from '../shared/schema';
import type { AnggotaRecord } from '../shared/schema';
import { apiRequest } from '../lib/api';
import { exportToCsv, exportToExcel, parseSpreadsheetFile } from '../lib/exporters';
import type { ParsedWorkbookSheet } from '../lib/exporters';
import type { PageSharedProps } from '../lib/types';
import { EmptyState, ErrorBanner, btnPrimary, btnSecondary, inputClass, labelClass } from '../components/UiPrimitives';

const TARGET_FIELDS = [
  { key: 'idAnggota', label: 'ID Anggota', required: false },
  { key: 'namaLengkap', label: 'Nama Lengkap', required: true },
  { key: 'nik', label: 'NIK', required: false },
  { key: 'jenisKelamin', label: 'Jenis Kelamin', required: false },
  { key: 'tempatLahir', label: 'Tempat Lahir', required: false },
  { key: 'tanggalLahir', label: 'Tanggal Lahir', required: false },
  { key: 'alamatLengkap', label: 'Alamat Lengkap', required: false },
  { key: 'rtRw', label: 'RT / RW', required: false },
  { key: 'desaKelurahan', label: 'Desa / Kelurahan', required: true },
  { key: 'noTelepon', label: 'No. Telepon / WA', required: false },
  { key: 'email', label: 'Email', required: false },
  { key: 'jabatan', label: 'Jabatan', required: false },
  { key: 'tanggalBergabung', label: 'Tanggal Bergabung', required: false },
  { key: 'statusKeanggotaan', label: 'Status Keanggotaan', required: false },
  { key: 'keterangan', label: 'Keterangan', required: false },
] as const;

type TargetKey = (typeof TARGET_FIELDS)[number]['key'];

interface ValidatedRow {
  rowIndex: number;
  sourceSheet: string;
  data: Record<TargetKey, string>;
  status: 'valid' | 'duplicate' | 'error';
  issues: string[];
  include: boolean;
}

const AUTO_MAP_ALIASES: Record<TargetKey, string[]> = {
  idAnggota: [
    'IDANGGOTA',
    'NOIDANGGOTA',
    'NOMORIDANGGOTA',
    'NOANGGOTA',
    'NOMORANGGOTA',
    'KODEANGGOTA',
    'IDANGGOTAPSI',
    'IDANGGOTAKTA',
    'IDANGGOTAMANUAL',
    'IDKADER',
    'NOKADER',
    'NOMORKADER',
    'IDKTA',
    'NOKTA',
    'NOMORKTA',
    'KTA',
    'NOID',
  ],
  namaLengkap: ['NAMALENGKAP', 'NAMA', 'NAMAANGGOTA'],
  nik: ['NIK', 'NOKTP', 'KTP'],
  jenisKelamin: ['JENISKELAMIN', 'JK', 'GENDER'],
  tempatLahir: ['TEMPATLAHIR', 'TMPLAHIR'],
  tanggalLahir: ['TANGGALLAHIR', 'TGLLAHIR'],
  alamatLengkap: ['ALAMATLENGKAP', 'ALAMAT'],
  rtRw: ['RTRW', 'RT'],
  desaKelurahan: ['DESAKELURAHAN', 'DESA', 'KELURAHAN'],
  noTelepon: ['NOTELEPONWA', 'NOTELEPON', 'NOHP', 'WA', 'TELEPON', 'HP'],
  email: ['EMAIL', 'SUREL'],
  jabatan: ['JABATAN', 'JABATANORGANISASI', 'POSISI'],
  tanggalBergabung: ['TANGGALBERGABUNG', 'TGLBERGABUNG', 'TGLGABUNG'],
  statusKeanggotaan: ['STATUSKEANGGOTAAN', 'STATUSANGGOTA', 'STATUS'],
  keterangan: ['KETERANGAN', 'KET', 'CATATAN'],
};

const ID_ANGGOTA_PREFIXES = ['IDANGGOTA', 'IDKADER', 'IDKTA', 'NOANGGOTA', 'NOMORANGGOTA', 'NOKTA', 'NOMORKTA'];

function autoMap(headers: string[]): Record<TargetKey, number> {
  const norm = headers.map(normalizeKey);
  const out = {} as Record<TargetKey, number>;
  for (const f of TARGET_FIELDS) {
    const aliases = AUTO_MAP_ALIASES[f.key];
    let found = -1;
    for (const alias of aliases) {
      const idx = norm.indexOf(alias);
      if (idx >= 0) {
        found = idx;
        break;
      }
    }
    if (found < 0 && f.key === 'idAnggota') {
      found = norm.findIndex((h) => ID_ANGGOTA_PREFIXES.some((p) => h.startsWith(p)));
    }
    out[f.key] = found;
  }
  return out;
}

export function ImportPage({ permissions, notify, confirm, onDataChanged }: PageSharedProps) {
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [fileName, setFileName] = useState('');
  const [sheets, setSheets] = useState<ParsedWorkbookSheet[]>([]);
  const [selectedSheetName, setSelectedSheetName] = useState('');
  const [combine14Villages, setCombine14Villages] = useState(false);
  const [mapping, setMapping] = useState<Record<TargetKey, number>>({} as Record<TargetKey, number>);
  const [validated, setValidated] = useState<ValidatedRow[]>([]);
  const [filterView, setFilterView] = useState<'all' | 'valid' | 'duplicate' | 'error'>('all');
  const [syncVillageSheets, setSyncVillageSheets] = useState(true);
  const [allowDuplicateNik, setAllowDuplicateNik] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<{
    imported: number;
    skipped: number;
    failed: number;
    errors: Array<{ index: number; nama: string; reason: string }>;
    warnings?: string[];
  } | null>(null);

  if (!permissions.canImport) {
    return <ErrorBanner message="Peran Anda tidak memiliki izin melakukan import data." />;
  }

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      const parsed = await parseSpreadsheetFile(file);
      if (parsed.length === 0) {
        setError('File tidak berisi baris data yang dapat dibaca.');
        return;
      }
      setFileName(file.name);
      setSheets(parsed);
      const villageMatches = parsed.filter((s) => VILLAGE_SHEET_NAMES.includes(s.name.toUpperCase()));
      const autoCombine = villageMatches.length >= 2;
      setCombine14Villages(autoCombine);
      const first = autoCombine ? villageMatches[0] : parsed[0];
      setSelectedSheetName(first.name);
      setMapping(autoMap(first.headers));
      setStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membaca file. Pastikan format .xlsx atau .csv valid.');
    } finally {
      setBusy(false);
    }
  };

  const activeSheet = sheets.find((s) => s.name === selectedSheetName) ?? sheets[0];
  const villageSheetsFound = sheets.filter((s) => VILLAGE_SHEET_NAMES.includes(s.name.toUpperCase()));

  const runValidation = async () => {
    if (!activeSheet) return;
    setBusy(true);
    setError(null);
    try {
      const existingRes = await apiRequest<{ items: AnggotaRecord[] }>('/anggota', { query: { pageSize: 5000, includeArchive: '1' } });
      const existingIds = new Set(
        existingRes.items.filter((a) => !a.idAnggotaMissing).map((a) => normalizeMemberId(a.idAnggota)).filter(Boolean),
      );
      const existingNiks = new Set(existingRes.items.filter((a) => !a.nikMasked && a.nik).map((a) => a.nik));
      const seenIds = new Set<string>();
      const seenNiks = new Set<string>();

      const sourceList = combine14Villages ? villageSheetsFound : [activeSheet];
      const out: ValidatedRow[] = [];
      let counter = 0;

      for (const sh of sourceList) {
        const shMap = combine14Villages ? autoMap(sh.headers) : mapping;
        const isVillage = VILLAGE_SHEET_NAMES.includes(sh.name.toUpperCase());
        for (const rawRow of sh.rows) {
          counter++;
          const data = {} as Record<TargetKey, string>;
          for (const f of TARGET_FIELDS) {
            const idx = shMap[f.key];
            data[f.key] = idx >= 0 ? String(rawRow[idx] ?? '').trim() : '';
          }
          if (!data.desaKelurahan && isVillage) data.desaKelurahan = sh.name.toUpperCase();
          data.idAnggota = normalizeMemberId(data.idAnggota);
          data.desaKelurahan = normalizeVillageName(data.desaKelurahan || (permissions.allowedVillage ?? ''));
          data.nik = data.nik.replace(/\D/g, '');
          data.jenisKelamin = normalizeGender(data.jenisKelamin);
          data.tanggalLahir = toIsoDate(data.tanggalLahir);
          data.tanggalBergabung = toIsoDate(data.tanggalBergabung);
          data.statusKeanggotaan = normalizeMemberStatus(data.statusKeanggotaan || 'Belum Verifikasi');

          const issues: string[] = [];
          let status: ValidatedRow['status'] = 'valid';

          const idErr = validateMemberId(data.idAnggota);
          if (idErr) issues.push(idErr);
          if (!data.namaLengkap) issues.push('Nama lengkap kosong');
          if (!data.desaKelurahan) issues.push('Desa / Kelurahan kosong');
          if (!permissions.isAllRegions && data.desaKelurahan !== permissions.allowedVillage) {
            issues.push(`Di luar wilayah akses (${permissions.allowedVillage})`);
          }
          if (data.nik && data.nik.length !== 16) issues.push(`NIK harus 16 digit (saat ini ${data.nik.length})`);
          if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) issues.push('Format email tidak valid');

          if (issues.length > 0) {
            status = 'error';
          } else {
            const upperId = data.idAnggota.toUpperCase();
            if (upperId && (existingIds.has(upperId) || seenIds.has(upperId))) {
              status = 'duplicate';
              issues.push(existingIds.has(upperId) ? 'ID Anggota sudah ada di database' : 'ID Anggota ganda di file');
            }
            if (data.nik && (existingNiks.has(data.nik) || seenNiks.has(data.nik))) {
              status = 'duplicate';
              issues.push(existingNiks.has(data.nik) ? 'NIK sudah ada di database' : 'NIK ganda di file');
            }
          }

          if (data.idAnggota) seenIds.add(data.idAnggota.toUpperCase());
          if (data.nik) seenNiks.add(data.nik);

          out.push({
            rowIndex: counter,
            sourceSheet: sh.name,
            data,
            status,
            issues,
            include: status === 'valid',
          });
        }
      }

      setValidated(out);
      setStep(3);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memvalidasi data terhadap database.');
    } finally {
      setBusy(false);
    }
  };

  const updateRowField = (rowIndex: number, key: TargetKey, value: string) => {
    setValidated((prev) =>
      prev.map((r) => {
        if (r.rowIndex !== rowIndex) return r;
        const formatted = key === 'nik' ? value.replace(/\D/g, '') : key === 'idAnggota' ? value.toUpperCase() : value;
        const nextData = { ...r.data, [key]: formatted };
        const issues: string[] = [];
        const idErr = validateMemberId(normalizeMemberId(nextData.idAnggota));
        if (idErr) issues.push(idErr);
        if (!nextData.namaLengkap.trim()) issues.push('Nama lengkap kosong');
        if (!normalizeVillageName(nextData.desaKelurahan)) issues.push('Desa / Kelurahan kosong');
        if (nextData.nik && nextData.nik.length !== 16) issues.push('NIK harus 16 digit');
        const nextStatus: ValidatedRow['status'] = issues.length > 0 ? 'error' : r.status === 'duplicate' ? 'duplicate' : 'valid';
        return { ...r, data: nextData, status: nextStatus, issues, include: nextStatus === 'valid' };
      }),
    );
  };

  const selectedRows = validated.filter((r) => r.include);
  const validCount = validated.filter((r) => r.status === 'valid').length;
  const dupCount = validated.filter((r) => r.status === 'duplicate').length;
  const errCount = validated.filter((r) => r.status === 'error').length;

  const executeImport = () => {
    confirm({
      title: 'Jalankan Import ke Google Sheets?',
      description: `Akan menyimpan ${selectedRows.length} baris anggota secara bertahap ke sheet ANGGOTA${syncVillageSheets ? ' dan menyinkronkannya ke sheet wilayah masing-masing' : ''}.`,
      confirmLabel: 'Mulai Import',
      onConfirm: async () => {
        setBusy(true);
        setError(null);
        const totalReport = {
          imported: 0,
          skipped: 0,
          failed: 0,
          errors: [] as Array<{ index: number; nama: string; reason: string }>,
          warnings: [] as string[],
        };
        try {
          const chunkSize = 200;
          for (let i = 0; i < selectedRows.length; i += chunkSize) {
            const batch = selectedRows.slice(i, i + chunkSize).map((r) => ({
              ...r.data,
              idAnggota: normalizeMemberId(r.data.idAnggota),
            }));
            setProgress(`Menyimpan ${Math.min(i + chunkSize, selectedRows.length)} / ${selectedRows.length} baris...`);
            const res = await apiRequest<typeof totalReport>('/anggota/import', {
              method: 'POST',
              body: { rows: batch, allowDuplicateNik, syncVillageSheets },
            });
            totalReport.imported += res.imported;
            totalReport.skipped += res.skipped;
            totalReport.failed += res.failed;
            totalReport.errors.push(...res.errors);
            for (const w of res.warnings ?? []) {
              if (!totalReport.warnings.includes(w)) totalReport.warnings.push(w);
            }
          }
          setReport(totalReport);
          setStep(5);
          onDataChanged();
          notify('success', `Import selesai: ${totalReport.imported} data tersimpan.`);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Terjadi kesalahan saat menyimpan import.');
        } finally {
          setBusy(false);
          setProgress('');
        }
      },
    });
  };

  const downloadTemplate = async () => {
    await exportToExcel({
      filename: 'template-import-anggota-psi-cikupa.xlsx',
      sheetName: 'ANGGOTA',
      columns: [...SHEET_HEADERS.ANGGOTA],
      rows: [],
    });
  };

  const displayed = validated.filter((r) => filterView === 'all' || r.status === filterView);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Import Data Excel / CSV</h1>
          <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">
            Upload, pratinjau, pemetaan kolom, validasi duplikat ID/NIK, perbaikan, dan simpan bertahap
          </p>
        </div>
        <button type="button" onClick={downloadTemplate} className={btnSecondary}>
          <Download className="h-4 w-4" /> Unduh Template .xlsx
        </button>
      </div>

      {/* Step indicator */}
      <div className="grid grid-cols-5 gap-2 text-xs">
        {[
          [1, 'Upload File'],
          [2, 'Sheet & Kolom'],
          [3, 'Validasi & Perbaiki'],
          [4, 'Ringkasan'],
          [5, 'Laporan Hasil'],
        ].map(([num, lbl]) => (
          <div
            key={String(num)}
            className={`px-3 py-2 rounded-lg border text-center truncate ${
              step === num
                ? 'border-[#C81E2B] bg-[#FEF2F2] dark:bg-[#2F1518] text-[#C81E2B] dark:text-[#FCA5A5] font-semibold'
                : step > (num as number)
                  ? 'border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] text-[#15803D] dark:text-[#4ADE80]'
                  : 'border-[#E4E7EC] dark:border-[#262B35] text-[#6B7280]'
            }`}
          >
            {num}. {lbl}
          </div>
        ))}
      </div>

      {error && <ErrorBanner message={error} />}

      {/* Step 1: Upload */}
      {step === 1 && (
        <div className="rounded-xl border border-dashed border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#14171C] p-12 text-center space-y-4">
          <FileSpreadsheet className="h-10 w-10 text-[#C81E2B] mx-auto" />
          <div>
            <p className="font-display text-base font-semibold">Pilih file Excel (.xlsx) atau CSV</p>
            <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] mt-1 max-w-md mx-auto">
              Mendukung workbook asli PSI DPC Cikupa multi-sheet (otomatis mendeteksi 14 sheet desa/kelurahan) maupun file CSV tunggal.
            </p>
          </div>
          <label className={`${btnPrimary} inline-flex cursor-pointer`}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            {busy ? 'Membaca file...' : 'Pilih Berkas'}
            <input type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => handleFile(e.target.files?.[0])} />
          </label>
        </div>
      )}

      {/* Step 2: Sheet selection, preview & column mapping */}
      {step === 2 && activeSheet && (
        <div className="space-y-4">
          <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold">{fileName}</p>
                <p className="text-xs text-[#6B7280]">{sheets.length} sheet terdeteksi · {villageSheetsFound.length} cocok dengan nama 14 desa Cikupa</p>
              </div>
              <button type="button" onClick={() => { setStep(1); setSheets([]); }} className={btnSecondary}>Ganti File</button>
            </div>

            {villageSheetsFound.length >= 2 && (
              <label className="flex items-center gap-2 p-3 rounded-lg bg-[#F8F9FA] dark:bg-[#1C2028] border border-[#E4E7EC] dark:border-[#262B35] text-xs cursor-pointer">
                <input type="checkbox" checked={combine14Villages} onChange={(e) => setCombine14Villages(e.target.checked)} className="accent-[#C81E2B]" />
                <span>
                  <strong>Gabungkan otomatis {villageSheetsFound.length} sheet wilayah</strong> ({villageSheetsFound.reduce((s, sh) => s + sh.rows.length, 0)} total baris) dengan nama desa otomatis mengikuti nama sheet.
                </span>
              </label>
            )}

            {!combine14Villages && (
              <>
                <div className="max-w-sm">
                  <label className={labelClass}>Pilih Sheet Sumber</label>
                  <select
                    value={activeSheet.name}
                    onChange={(e) => {
                      const sh = sheets.find((s) => s.name === e.target.value);
                      if (sh) { setSelectedSheetName(sh.name); setMapping(autoMap(sh.headers)); }
                    }}
                    className={inputClass}
                  >
                    {sheets.map((s) => <option key={s.name} value={s.name}>{s.name} ({s.rows.length} baris)</option>)}
                  </select>
                </div>

                <div>
                  <p className="text-xs font-semibold mb-2">Pemetaan Kolom ke Sheet ANGGOTA</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {TARGET_FIELDS.map((f) => (
                      <div key={f.key}>
                        <label className={labelClass}>{f.label}{f.required ? ' *' : ''}</label>
                        <select
                          value={mapping[f.key] ?? -1}
                          onChange={(e) => setMapping({ ...mapping, [f.key]: Number(e.target.value) })}
                          className={inputClass}
                        >
                          <option value={-1}>— Abaikan / Kosong —</option>
                          {activeSheet.headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}

            <div>
              <p className="text-xs font-semibold mb-2">Pratinjau 5 Baris Pertama ({activeSheet.name})</p>
              <div className="overflow-x-auto border border-[#E4E7EC] dark:border-[#262B35] rounded-lg">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#F8F9FA] dark:bg-[#1C2028]">
                    <tr>{activeSheet.headers.map((h, i) => <th key={i} className="px-2.5 py-1.5 whitespace-nowrap">{h}</th>)}</tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                    {activeSheet.rows.slice(0, 5).map((r, i) => (
                      <tr key={i}>{activeSheet.headers.map((_, c) => <td key={c} className="px-2.5 py-1.5 whitespace-nowrap">{r[c] || ''}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={runValidation} disabled={busy} className={btnPrimary}>
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                Validasi & Cek Duplikat →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Step 3: Validate, detect duplicates, fix/skip */}
      {step === 3 && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#E4E7EC]/60 dark:bg-[#1C2028] text-xs">
              {[
                ['all', `Semua (${validated.length})`],
                ['valid', `Valid (${validCount})`],
                ['duplicate', `Duplikat (${dupCount})`],
                ['error', `Bermasalah (${errCount})`],
              ].map(([k, lbl]) => (
                <button key={k} type="button" onClick={() => setFilterView(k as typeof filterView)} className={`px-3 py-1.5 rounded-md font-medium ${filterView === k ? 'bg-white dark:bg-[#14171C] shadow-sm' : 'text-[#6B7280]'}`}>
                  {lbl}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setStep(2)} className={btnSecondary}>← Kembali</button>
              <button type="button" disabled={selectedRows.length === 0} onClick={() => setStep(4)} className={btnPrimary}>
                Lanjut Ringkasan ({selectedRows.length}) →
              </button>
            </div>
          </div>

          <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden">
            {displayed.length === 0 ? (
              <EmptyState title="Tidak ada baris pada kategori ini" description="Pilih filter lain untuk memeriksa data." />
            ) : (
              <div className="overflow-x-auto max-h-[520px]">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] sticky top-0 border-b border-[#E4E7EC] dark:border-[#262B35]">
                    <tr>
                      <th className="px-3 py-2 w-10">Pilih</th>
                      <th className="px-3 py-2">Sheet</th>
                      <th className="px-3 py-2">ID Anggota</th>
                      <th className="px-3 py-2">Nama Lengkap</th>
                      <th className="px-3 py-2">NIK</th>
                      <th className="px-3 py-2">Desa / Kelurahan</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Catatan Validasi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                    {displayed.slice(0, 300).map((r) => (
                      <tr key={r.rowIndex}>
                        <td className="px-3 py-1.5">
                          <input
                            type="checkbox"
                            disabled={r.status === 'error'}
                            checked={r.include}
                            onChange={(e) => setValidated((prev) => prev.map((x) => x.rowIndex === r.rowIndex ? { ...x, include: e.target.checked } : x))}
                            className="accent-[#C81E2B]"
                          />
                        </td>
                        <td className="px-3 py-1.5 text-[#6B7280] whitespace-nowrap">{r.sourceSheet}</td>
                        <td className="px-3 py-1.5">
                          <input
                            type="text"
                            maxLength={50}
                            value={r.data.idAnggota}
                            placeholder="Otomatis"
                            onChange={(e) => updateRowField(r.rowIndex, 'idAnggota', e.target.value)}
                            className="px-2 py-1 rounded border border-[#E4E7EC] dark:border-[#343B48] bg-transparent font-mono uppercase w-32"
                          />
                        </td>
                        <td className="px-3 py-1.5">
                          <input type="text" value={r.data.namaLengkap} onChange={(e) => updateRowField(r.rowIndex, 'namaLengkap', e.target.value)} className="px-2 py-1 rounded border border-[#E4E7EC] dark:border-[#343B48] bg-transparent w-44" />
                        </td>
                        <td className="px-3 py-1.5">
                          <input type="text" maxLength={16} value={r.data.nik} onChange={(e) => updateRowField(r.rowIndex, 'nik', e.target.value)} className="px-2 py-1 rounded border border-[#E4E7EC] dark:border-[#343B48] bg-transparent font-mono w-36" />
                        </td>
                        <td className="px-3 py-1.5">
                          <input type="text" value={r.data.desaKelurahan} onChange={(e) => updateRowField(r.rowIndex, 'desaKelurahan', e.target.value)} className="px-2 py-1 rounded border border-[#E4E7EC] dark:border-[#343B48] bg-transparent w-36" />
                        </td>
                        <td className="px-3 py-1.5 whitespace-nowrap">
                          <span className={r.status === 'valid' ? 'text-[#15803D] font-medium' : r.status === 'duplicate' ? 'text-[#B45309] font-medium' : 'text-[#B91C1C] font-medium'}>
                            {r.status === 'valid' ? 'Valid' : r.status === 'duplicate' ? 'Duplikat' : 'Bermasalah'}
                          </span>
                        </td>
                        <td className="px-3 py-1.5 text-[#6B7280]">{r.issues.join('; ') || 'Siap disimpan'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Step 4: Summary */}
      {step === 4 && (
        <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-6 max-w-xl space-y-4">
          <h2 className="font-display text-lg font-semibold">Ringkasan Sebelum Menyimpan</h2>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div className="p-3 rounded-lg bg-[#F8F9FA] dark:bg-[#1C2028]"><dt className="text-xs text-[#6B7280]">Total Baris File</dt><dd className="font-mono text-xl font-semibold">{validated.length}</dd></div>
            <div className="p-3 rounded-lg bg-[#F8F9FA] dark:bg-[#1C2028]"><dt className="text-xs text-[#6B7280]">Akan Disimpan</dt><dd className="font-mono text-xl font-semibold text-[#15803D]">{selectedRows.length}</dd></div>
            <div className="p-3 rounded-lg bg-[#F8F9FA] dark:bg-[#1C2028]"><dt className="text-xs text-[#6B7280]">Duplikat Dilewati</dt><dd className="font-mono text-xl font-semibold text-[#B45309]">{validated.filter((r) => r.status === 'duplicate' && !r.include).length}</dd></div>
            <div className="p-3 rounded-lg bg-[#F8F9FA] dark:bg-[#1C2028]"><dt className="text-xs text-[#6B7280]">Bermasalah Dilewati</dt><dd className="font-mono text-xl font-semibold text-[#B91C1C]">{errCount}</dd></div>
          </dl>
          <div className="space-y-2 text-xs pt-2">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={syncVillageSheets} onChange={(e) => setSyncVillageSheets(e.target.checked)} className="accent-[#C81E2B]" />
              Sinkronkan juga ke 14 sheet wilayah desa/kelurahan terkait
            </label>
            {permissions.canOverrideDuplicateNik && (
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={allowDuplicateNik} onChange={(e) => setAllowDuplicateNik(e.target.checked)} className="accent-[#C81E2B]" />
                Izinkan simpan baris yang dicentang walau NIK duplikat
              </label>
            )}
          </div>
          {progress && <p className="text-xs text-[#C81E2B] font-medium">{progress}</p>}
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E4E7EC] dark:border-[#262B35]">
            <button type="button" disabled={busy} onClick={() => setStep(3)} className={btnSecondary}>← Kembali</button>
            <button type="button" disabled={busy || selectedRows.length === 0} onClick={executeImport} className={btnPrimary}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Simpan {selectedRows.length} Data
            </button>
          </div>
        </div>
      )}

      {/* Step 5: Report */}
      {step === 5 && report && (
        <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-6 max-w-xl space-y-4">
          <div className="flex items-center gap-2.5 text-[#15803D]">
            <CheckCircle2 className="h-6 w-6" />
            <h2 className="font-display text-lg font-semibold">Import Selesai</h2>
          </div>
          <p className="text-sm">
            Berhasil disimpan: <strong className="font-mono">{report.imported}</strong> · Dilewati: <strong className="font-mono">{report.skipped}</strong> · Gagal: <strong className="font-mono">{report.failed}</strong>
          </p>
          {report.warnings && report.warnings.length > 0 && (
            <div className="rounded-lg border border-[#FCD34D] dark:border-[#854D0E] bg-[#FFFBEB] dark:bg-[#2A1F0B] p-3.5 space-y-1 text-xs text-[#92400E] dark:text-[#FDE68A]">
              <p className="font-semibold">Catatan Sinkronisasi Sheet Wilayah</p>
              <ul className="list-disc pl-4 space-y-0.5">
                {report.warnings.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            </div>
          )}
          {report.errors.length > 0 && (
            <button
              type="button"
              onClick={() => exportToCsv({ filename: 'laporan-error-import.csv', columns: ['Baris', 'Nama', 'Alasan'], rows: report.errors.map((e) => [e.index, e.nama, e.reason]) })}
              className={btnSecondary}
            >
              <Download className="h-4 w-4" /> Unduh Laporan Baris Gagal
            </button>
          )}
          <div className="pt-2">
            <button type="button" onClick={() => { setStep(1); setSheets([]); setValidated([]); setReport(null); }} className={btnPrimary}>
              Import File Lain
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
