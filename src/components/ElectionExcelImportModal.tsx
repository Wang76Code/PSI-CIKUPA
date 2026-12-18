import { useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import { exportToExcel, parseSpreadsheetFile } from '../lib/exporters';
import { formatUserFriendlyFirestoreError } from '../lib/firestoreClient';
import { ErrorBanner, Modal, btnPrimary, btnSecondary } from './UiPrimitives';

export interface ParsedImportRow<T> {
  rowNumber: number;
  ok: true;
  item: T;
  preview: string[];
}

export interface FailedImportRow {
  rowNumber: number;
  ok: false;
  error: string;
}

export type ImportRowResult<T> = ParsedImportRow<T> | FailedImportRow;

export function normalizeImportHeaderKey(raw: string): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function ElectionExcelImportModal<T>({
  open,
  title,
  description,
  templateFilename,
  templateColumns,
  columnHints,
  previewHeaders,
  parseRows,
  onCommit,
  onClose,
}: {
  open: boolean;
  title: string;
  description: string;
  templateFilename: string;
  templateColumns: string[];
  columnHints: Array<{ col: string; note: string }>;
  previewHeaders: string[];
  parseRows: (rows: Array<{ rowNumber: number; record: Record<string, string> }>) => ImportRowResult<T>[];
  onCommit: (validItems: T[]) => Promise<void>;
  onClose: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<ImportRowResult<T>[] | null>(null);

  const reset = () => {
    setFileName('');
    setError(null);
    setResults(null);
    if (inputRef.current) inputRef.current.value = '';
  };

  const handleClose = () => {
    if (committing) return;
    reset();
    onClose();
  };

  const handleDownloadTemplate = async () => {
    await exportToExcel({
      filename: templateFilename,
      sheetName: 'Template',
      columns: templateColumns,
      rows: [],
    });
  };

  const handleFile = async (file?: File) => {
    if (!file) return;
    setError(null);
    setResults(null);
    setParsing(true);
    setFileName(file.name);
    try {
      if (file.size > 10 * 1024 * 1024) {
        throw new Error('Ukuran file maksimal 10 MB.');
      }
      const sheets = await parseSpreadsheetFile(file);
      if (sheets.length === 0 || sheets[0].rows.length === 0) {
        throw new Error('File tidak berisi baris data. Pastikan format .xlsx atau .csv sesuai template.');
      }
      const sheet = sheets[0];
      if (sheet.rows.length > 2000) {
        throw new Error('Maksimal 2.000 baris per kali impor agar proses tetap cepat dan aman.');
      }
      const headerKeys = sheet.headers.map(normalizeImportHeaderKey);
      const mapped = sheet.rows.map((cells, idx) => {
        const record: Record<string, string> = {};
        headerKeys.forEach((k, cIdx) => {
          if (k) record[k] = String(cells[cIdx] ?? '').trim();
        });
        return { rowNumber: sheet.headerRowIndex + 2 + idx, record };
      });
      setResults(parseRows(mapped));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membaca file.');
    } finally {
      setParsing(false);
    }
  };

  const validRows = (results ?? []).filter((r): r is ParsedImportRow<T> => r.ok);
  const failedRows = (results ?? []).filter((r): r is FailedImportRow => !r.ok);

  const handleCommit = async () => {
    if (validRows.length === 0) return;
    setCommitting(true);
    setError(null);
    try {
      await onCommit(validRows.map((r) => r.item));
      reset();
      onClose();
    } catch (err) {
      setError(formatUserFriendlyFirestoreError(err));
    } finally {
      setCommitting(false);
    }
  };

  return (
    <Modal
      open={open}
      title={title}
      subtitle={description}
      onClose={handleClose}
      maxWidth="max-w-4xl"
      footer={
        <>
          <button type="button" onClick={handleClose} disabled={committing} className={btnSecondary}>
            Batal
          </button>
          <button
            type="button"
            disabled={committing || parsing || validRows.length === 0}
            onClick={() => void handleCommit()}
            className={btnPrimary}
          >
            {committing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            Impor {validRows.length > 0 ? `${validRows.length.toLocaleString('id-ID')} Baris Valid` : 'Data'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-[#F8F9FA] dark:bg-[#1C2028] p-3.5">
          <div className="text-xs text-[#4B5563] dark:text-[#D1D5DB] space-y-1">
            <p className="font-semibold text-[#111827] dark:text-[#F3F4F6]">1. Unduh template kolom resmi (.xlsx)</p>
            <p>Template berisi header kosong tanpa data contoh tiruan. Baris dengan kode yang sama akan diperbarui tanpa mengubah riwayat pembuatan.</p>
          </div>
          <button type="button" onClick={() => void handleDownloadTemplate()} className={`${btnSecondary} text-xs py-1.5 px-3`}>
            <Download className="h-3.5 w-3.5" />
            Unduh Template .xlsx
          </button>
        </div>

        <details className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] px-3.5 py-2.5 text-xs">
          <summary className="cursor-pointer font-medium text-[#374151] dark:text-[#D1D5DB] select-none">
            Panduan kolom ({templateColumns.length} kolom)
          </summary>
          <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-[#4B5563] dark:text-[#9CA3AF]">
            {columnHints.map((h) => (
              <div key={h.col} className="leading-snug">
                <span className="font-mono font-medium text-[#111827] dark:text-[#F3F4F6]">{h.col}</span>
                <span> — {h.note}</span>
              </div>
            ))}
          </div>
        </details>

        <div className="rounded-lg border border-dashed border-[#D0D5DD] dark:border-[#343B48] p-5 text-center space-y-2.5">
          <FileSpreadsheet className="h-7 w-7 text-[#6B7280] mx-auto" />
          <div className="space-y-1">
            <p className="text-sm font-medium text-[#111827] dark:text-[#F3F4F6]">
              {fileName || '2. Pilih file Excel (.xlsx) atau CSV'}
            </p>
            <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">Maksimal 10 MB · hingga 2.000 baris per impor</p>
          </div>
          <input
            ref={inputRef}
            type="file"
            accept=".xlsx,.csv"
            className="hidden"
            onChange={(e) => void handleFile(e.target.files?.[0])}
          />
          <button
            type="button"
            disabled={parsing || committing}
            onClick={() => inputRef.current?.click()}
            className={`${btnSecondary} text-xs`}
          >
            {parsing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
            {fileName ? 'Pilih File Lain' : 'Pilih File'}
          </button>
        </div>

        {error && <ErrorBanner message={error} />}

        {results && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#15803D] dark:text-[#4ADE80]">
                <CheckCircle2 className="h-4 w-4" />
                {validRows.length.toLocaleString('id-ID')} valid
              </span>
              <span className="inline-flex items-center gap-1.5 font-medium text-[#B91C1C] dark:text-[#F87171]">
                <AlertCircle className="h-4 w-4" />
                {failedRows.length.toLocaleString('id-ID')} ditolak / dilewati
              </span>
              <span className="text-[#6B7280] dark:text-[#9CA3AF]">
                Total {results.length.toLocaleString('id-ID')} baris
              </span>
            </div>

            {failedRows.length > 0 && (
              <div className="rounded-lg border border-[#FECACA] dark:border-[#7F1D1D] bg-[#FEF2F2] dark:bg-[#2A1215] p-3 max-h-40 overflow-y-auto text-xs space-y-1">
                <p className="font-semibold text-[#991B1B] dark:text-[#FCA5A5]">Baris bermasalah (tidak akan diimpor):</p>
                {failedRows.slice(0, 100).map((f) => (
                  <p key={`${f.rowNumber}-${f.error}`} className="text-[#991B1B] dark:text-[#FCA5A5]">
                    <span className="font-mono">Baris {f.rowNumber}:</span> {f.error}
                  </p>
                ))}
                {failedRows.length > 100 && (
                  <p className="text-[#991B1B] dark:text-[#FCA5A5] italic">
                    ...dan {failedRows.length - 100} baris bermasalah lainnya.
                  </p>
                )}
              </div>
            )}

            {validRows.length > 0 && (
              <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] overflow-hidden">
                <div className="px-3 py-2 bg-[#F8F9FA] dark:bg-[#1C2028] border-b border-[#E4E7EC] dark:border-[#262B35] text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                  Pratinjau data valid {validRows.length > 50 ? '(menampilkan 50 baris pertama)' : ''}
                </div>
                <div className="overflow-x-auto max-h-56">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-[#4B5563] dark:text-[#9CA3AF] border-b border-[#E4E7EC] dark:border-[#262B35]">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium">#</th>
                        {previewHeaders.map((h) => (
                          <th key={h} className="px-3 py-2 text-left font-medium whitespace-nowrap">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                      {validRows.slice(0, 50).map((r) => (
                        <tr key={r.rowNumber}>
                          <td className="px-3 py-1.5 font-mono text-[#6B7280] tabular-nums">{r.rowNumber}</td>
                          {r.preview.map((cell, i) => (
                            <td key={i} className="px-3 py-1.5 whitespace-nowrap text-[#111827] dark:text-[#F3F4F6]">{cell || '—'}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
