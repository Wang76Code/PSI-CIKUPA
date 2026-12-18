import type { ReactNode } from 'react';
import { AlertCircle, CheckCircle2, ChevronLeft, ChevronRight, Info, Loader2, X } from 'lucide-react';
import { PsiLogo } from './PsiLogo';

export interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}

export function ToastContainer({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div
      className="fixed bottom-4 right-4 z-[70] flex flex-col gap-2 max-w-md w-[calc(100vw-2rem)] no-print"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className="flex items-start gap-3 px-4 py-3 rounded-lg border bg-white dark:bg-[#1C2028] border-[#E4E7EC] dark:border-[#262B35] shadow-md text-sm text-[#111827] dark:text-[#F3F4F6]"
        >
          {t.type === 'success' && <CheckCircle2 className="h-4 w-4 text-[#15803D] dark:text-[#4ADE80] mt-0.5 shrink-0" />}
          {t.type === 'error' && <AlertCircle className="h-4 w-4 text-[#B91C1C] dark:text-[#F87171] mt-0.5 shrink-0" />}
          {t.type === 'info' && <Info className="h-4 w-4 text-[#475569] dark:text-[#94A3B8] mt-0.5 shrink-0" />}
          <span className="flex-1 leading-snug">{t.message}</span>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            className="text-[#6B7280] hover:text-[#111827] dark:hover:text-white p-0.5"
            aria-label="Tutup notifikasi"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
    </div>
  );
}

// Clean, unboxed semantic status text (zero-pill discipline)
export function StatusText({ status, className = '' }: { status: string; className?: string }) {
  const s = String(status ?? '').trim();
  const upper = s.toUpperCase();
  let color = 'text-[#475569] dark:text-[#94A3B8]';
  if (['AKTIF', 'HADIR', 'SELESAI', 'BERHASIL', 'TERVERIFIKASI', 'DITERIMA', 'TERPASANG'].includes(upper)) {
    color = 'text-[#15803D] dark:text-[#4ADE80]';
  } else if (upper.includes('BELUM') || ['IZIN', 'TERJADWAL', 'BERLANGSUNG', 'DRAF', 'MENUNGGU', 'DIROLLBACK'].includes(upper)) {
    color = 'text-[#B45309] dark:text-[#FBBF24]';
  } else if (upper.includes('TIDAK') || ['NONAKTIF', 'SAKIT', 'DIBATALKAN', 'GAGAL', 'DITOLAK', 'BERMASALAH', 'DICABUT'].includes(upper) || upper.includes('TANPA')) {
    color = 'text-[#B91C1C] dark:text-[#F87171]';
  } else if (upper === 'ARSIP' || upper === 'TERKUNCI') {
    color = 'text-[#6B7280] dark:text-[#9CA3AF]';
  }
  return <span className={`font-medium whitespace-nowrap ${color} ${className}`}>{s || '—'}</span>;
}

export function KpiCard({
  label,
  value,
  subtext,
  emphasis = false,
  onClick,
}: {
  label: string;
  value: number | string;
  subtext?: string;
  emphasis?: boolean;
  onClick?: () => void;
}) {
  const Comp = onClick ? 'button' : 'div';
  return (
    <Comp
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`text-left w-full p-4 sm:p-5 rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] transition-colors ${
        onClick ? 'hover:border-[#C81E2B]/50 cursor-pointer' : ''
      }`}
    >
      <p className="text-[13px] font-medium text-[#4B5563] dark:text-[#9CA3AF] truncate">{label}</p>
      <p
        className={`mt-1.5 font-mono tabular-nums font-semibold tracking-tight ${
          emphasis
            ? 'text-3xl text-[#C81E2B] dark:text-[#F87171]'
            : 'text-2xl text-[#111827] dark:text-[#F3F4F6]'
        }`}
      >
        {typeof value === 'number' ? value.toLocaleString('id-ID') : value}
      </p>
      {subtext && (
        <p className="mt-1 text-xs text-[#6B7280] dark:text-[#9CA3AF] truncate">{subtext}</p>
      )}
    </Comp>
  );
}

export function Modal({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
  maxWidth = 'max-w-2xl',
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  maxWidth?: string;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
    >
      <div
        className={`w-full ${maxWidth} rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] shadow-xl flex flex-col max-h-[90vh]`}
      >
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-[#E4E7EC] dark:border-[#262B35]">
          <div className="min-w-0">
            <h2 id="modal-title" className="font-display text-lg font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {title}
            </h2>
            {subtitle && (
              <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-[#6B7280] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] hover:text-[#111827] dark:hover:text-white shrink-0"
            aria-label="Tutup dialog"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="px-5 py-4 overflow-y-auto flex-1">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2.5 px-5 py-3.5 border-t border-[#E4E7EC] dark:border-[#262B35] bg-[#F8F9FA] dark:bg-[#0D0F12]/50 rounded-b-xl">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export interface ConfirmRequest {
  title: string;
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
  footerNote?: string;
  onConfirm: () => Promise<void> | void;
}

export function ConfirmDialog({
  request,
  busy,
  onCancel,
  onConfirm,
}: {
  request: ConfirmRequest | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!request) return null;
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 p-4 no-print"
      role="alertdialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] shadow-2xl p-5">
        <h3 className="font-display text-base font-semibold text-[#111827] dark:text-[#F3F4F6]">
          {request.title}
        </h3>
        <p className="mt-2 text-sm text-[#4B5563] dark:text-[#D1D5DB] leading-relaxed whitespace-pre-line">
          {request.description}
        </p>
        <p className="mt-3 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
          {request.footerNote ?? 'Perubahan ini akan langsung diterapkan ke database Google Sheets yang terhubung.'}
        </p>
        <div className="mt-5 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="px-4 py-2 text-sm font-medium rounded-lg border border-[#D0D5DD] dark:border-[#343B48] text-[#374151] dark:text-[#D1D5DB] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] disabled:opacity-50 whitespace-nowrap"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`px-4 py-2 text-sm font-medium rounded-lg text-white inline-flex items-center gap-2 disabled:opacity-50 whitespace-nowrap ${
              request.destructive
                ? 'bg-[#B91C1C] hover:bg-[#991B1B]'
                : 'bg-[#C81E2B] hover:bg-[#A51622]'
            }`}
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {request.confirmLabel || 'Konfirmasi & Simpan'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="py-12 px-6 text-center">
      <p className="text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">{title}</p>
      <p className="mt-1 text-sm text-[#6B7280] dark:text-[#9CA3AF] max-w-md mx-auto">{description}</p>
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function ErrorBanner({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-lg border border-[#FECACA] dark:border-[#7F1D1D] bg-[#FEF2F2] dark:bg-[#2A1215] text-sm text-[#991B1B] dark:text-[#FCA5A5]">
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="px-3 py-1.5 text-xs font-medium rounded-md border border-[#FCA5A5] dark:border-[#991B1B] hover:bg-white/60 dark:hover:bg-black/20 whitespace-nowrap"
        >
          Coba Lagi
        </button>
      )}
    </div>
  );
}

export function TableSkeleton({ rows = 6, cols = 6 }: { rows?: number; cols?: number }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <tbody>
          {Array.from({ length: rows }).map((_, r) => (
            <tr key={r} className="border-b border-[#E4E7EC] dark:border-[#262B35]">
              {Array.from({ length: cols }).map((_, c) => (
                <td key={c} className="px-4 py-3">
                  <div className="h-4 rounded bg-[#E4E7EC]/80 dark:bg-[#262B35] animate-pulse" />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pagination({
  page,
  totalPages,
  total,
  pageSize,
  onPageChange,
  onPageSizeChange,
}: {
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  onPageChange: (p: number) => void;
  onPageSizeChange?: (size: number) => void;
}) {
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-[#E4E7EC] dark:border-[#262B35] text-xs text-[#4B5563] dark:text-[#9CA3AF]">
      <div className="flex items-center gap-3">
        <span className="tabular-nums">
          Menampilkan <strong className="text-[#111827] dark:text-[#F3F4F6]">{from}–{to}</strong> dari{' '}
          <strong className="text-[#111827] dark:text-[#F3F4F6]">{total.toLocaleString('id-ID')}</strong> data
        </span>
        {onPageSizeChange && (
          <select
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            aria-label="Jumlah data per halaman"
            className="px-2 py-1 rounded border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#1C2028] text-[#111827] dark:text-[#F3F4F6]"
          >
            {[10, 20, 50, 100].map((s) => (
              <option key={s} value={s}>{s} / halaman</option>
            ))}
          </select>
        )}
      </div>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="p-1.5 rounded border border-[#D0D5DD] dark:border-[#343B48] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] disabled:opacity-40"
          aria-label="Halaman sebelumnya"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="px-2 tabular-nums">
          {page} / {totalPages}
        </span>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="p-1.5 rounded border border-[#D0D5DD] dark:border-[#343B48] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] disabled:opacity-40"
          aria-label="Halaman berikutnya"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

export function CursorPagination({
  pageIndex,
  itemCount,
  pageSize,
  hasMore,
  loading,
  onPrev,
  onNext,
  onPageSizeChange,
  totalLabel,
}: {
  pageIndex: number;
  itemCount: number;
  pageSize: number;
  hasMore: boolean;
  loading?: boolean;
  onPrev: () => void;
  onNext: () => void;
  onPageSizeChange?: (size: number) => void;
  totalLabel?: string;
}) {
  const from = itemCount === 0 ? 0 : pageIndex * pageSize + 1;
  const to = pageIndex * pageSize + itemCount;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-[#E4E7EC] dark:border-[#262B35] text-xs text-[#4B5563] dark:text-[#9CA3AF]">
      <div className="flex items-center gap-3">
        <span className="tabular-nums">
          Menampilkan <strong className="text-[#111827] dark:text-[#F3F4F6]">{from}–{to}</strong>
          {totalLabel ? <> · {totalLabel}</> : ' data pada halaman ini'}
        </span>
        {onPageSizeChange && (
          <select
            value={pageSize}
            disabled={loading}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            aria-label="Jumlah data per halaman"
            className="px-2 py-1 rounded border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#1C2028] text-[#111827] dark:text-[#F3F4F6]"
          >
            {[25, 50, 100].map((s) => (
              <option key={s} value={s}>{s} / halaman</option>
            ))}
          </select>
        )}
      </div>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={loading || pageIndex <= 0}
          onClick={onPrev}
          className="px-2.5 py-1.5 rounded border border-[#D0D5DD] dark:border-[#343B48] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
          aria-label="Halaman sebelumnya"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          Sebelumnya
        </button>
        <span className="px-2 tabular-nums">Hal. {pageIndex + 1}</span>
        <button
          type="button"
          disabled={loading || !hasMore}
          onClick={onNext}
          className="px-2.5 py-1.5 rounded border border-[#D0D5DD] dark:border-[#343B48] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
          aria-label="Halaman berikutnya"
        >
          Berikutnya
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

export function OfficialLetterhead({
  title,
  subtitle,
  customLogoUrl,
  forceLight = false,
}: {
  title: string;
  subtitle?: string;
  customLogoUrl?: string | null;
  forceLight?: boolean;
}) {
  const titleCls = forceLight ? 'text-[#111827]' : 'text-[#111827] dark:text-[#F3F4F6] print:text-[#111827]';
  const subCls = forceLight ? 'text-[#4B5563]' : 'text-[#4B5563] dark:text-[#9CA3AF] print:text-[#374151]';
  const ruleCls = forceLight ? 'border-[#E4E7EC]' : 'border-[#E4E7EC] dark:border-[#262B35] print:border-[#E4E7EC]';
  return (
    <div className="mb-5 pb-3 border-b-2 border-[#C81E2B]">
      <div className="flex items-center gap-4">
        <PsiLogo variant="mark" className="h-14 w-14" forceLight={forceLight} customLogoUrl={customLogoUrl} />
        <div className="flex-1">
          <p className="font-display text-sm font-bold text-[#C81E2B] tracking-wide">
            PARTAI SOLIDARITAS INDONESIA (PSI)
          </p>
          <p className={`font-display text-base font-bold ${titleCls}`}>
            DEWAN PENGURUS CABANG (DPC) KECAMATAN CIKUPA
          </p>
          <p className={`text-xs ${subCls}`}>
            Kabupaten Tangerang, Provinsi Banten · Partai Super Tbk.
          </p>
        </div>
      </div>
      <div className={`mt-3 pt-2 border-t ${ruleCls} flex flex-wrap items-baseline justify-between gap-2`}>
        <h2 className={`font-display text-lg font-bold ${titleCls}`}>
          {title}
        </h2>
        {subtitle && (
          <p className={`text-xs ${subCls}`}>{subtitle}</p>
        )}
      </div>
    </div>
  );
}

export const inputClass =
  'w-full px-3 py-2 text-sm rounded-lg border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#1C2028] text-[#111827] dark:text-[#F3F4F6] placeholder:text-[#9CA3AF] focus:border-[#C81E2B] focus:outline-none disabled:opacity-60';

export const labelClass =
  'block text-xs font-medium text-[#374151] dark:text-[#D1D5DB] mb-1';

export const btnPrimary =
  'px-4 py-2 text-sm font-medium rounded-lg bg-[#C81E2B] hover:bg-[#A51622] text-white inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer';

export const btnSecondary =
  'px-3.5 py-2 text-sm font-medium rounded-lg border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#1C2028] text-[#374151] dark:text-[#F3F4F6] hover:bg-[#F2F4F7] dark:hover:bg-[#262B35] inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer';

export const btnDanger =
  'px-3.5 py-2 text-sm font-medium rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] text-white inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer';
