import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Monitor, Share, Smartphone } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { Modal, btnPrimary, btnSecondary } from './UiPrimitives';

type InstallButtonVariant = 'header' | 'card' | 'menu' | 'sidebar';

export function PWAInstallButton({
  variant = 'header',
  onAction,
}: {
  variant?: InstallButtonVariant;
  onAction?: () => void;
}) {
  const { isInstallable, isInstalled, isIOS, isAndroid, isInIframe, install } = usePWAInstall();
  const [guideOpen, setGuideOpen] = useState(false);

  // Never show when already running as an installed standalone app
  if (isInstalled) return null;

  // Keep the compact top bar uncluttered unless the browser natively prompts install or on iOS
  if (variant === 'header' && !isInstallable && !isIOS) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      onAction?.();
      return;
    }
    setGuideOpen(true);
  };

  const label = isInstallable
    ? 'Install Aplikasi'
    : isIOS
      ? 'Pasang di iPhone'
      : 'Pasang di HP / Perangkat';

  const trigger =
    variant === 'header' ? (
      <button
        type="button"
        onClick={() => void handleClick()}
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#C81E2B]/30 bg-[#FEF2F2] dark:bg-[#2F1518] text-xs font-semibold text-[#C81E2B] dark:text-[#FCA5A5] hover:bg-[#FEE2E2] dark:hover:bg-[#3F1B20] transition-colors whitespace-nowrap cursor-pointer"
        aria-label={label}
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span className="hidden sm:inline">{isInstallable ? 'Install' : 'Pasang'}</span>
      </button>
    ) : variant === 'menu' ? (
      <button
        type="button"
        onClick={() => void handleClick()}
        className="w-full text-left px-3.5 py-2 text-xs hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] flex items-center gap-2 cursor-pointer"
      >
        <Smartphone className="h-3.5 w-3.5 text-[#C81E2B]" />
        {label}
      </button>
    ) : variant === 'sidebar' ? (
      <button
        type="button"
        onClick={() => void handleClick()}
        className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#C81E2B]/30 bg-[#FEF2F2] dark:bg-[#2F1518] text-xs font-medium text-[#C81E2B] dark:text-[#FCA5A5] hover:bg-[#FEE2E2] dark:hover:bg-[#3F1B20] transition-colors cursor-pointer"
      >
        <Smartphone className="h-3.5 w-3.5 shrink-0" />
        {isInstallable ? 'Install di Perangkat' : 'Pasang di HP'}
      </button>
    ) : (
      <button
        type="button"
        onClick={() => void handleClick()}
        className={`${isInstallable ? btnPrimary : btnSecondary} w-full py-2 text-xs`}
      >
        {isInstallable ? <Download className="h-4 w-4 shrink-0" /> : <Smartphone className="h-4 w-4 shrink-0 text-[#C81E2B]" />}
        <span>{label}</span>
      </button>
    );

  const modalNode = (
    <Modal
      open={guideOpen}
        title="Pasang SIMO PSI di Perangkat Anda"
        subtitle="Gunakan aplikasi layar penuh langsung dari layar utama seperti aplikasi HP."
        onClose={() => {
          setGuideOpen(false);
          onAction?.();
        }}
        maxWidth="max-w-md"
        footer={
          <button
            type="button"
            onClick={() => {
              setGuideOpen(false);
              onAction?.();
            }}
            className={btnPrimary}
          >
            Mengerti
          </button>
        }
      >
        <div className="space-y-4 text-sm text-[#374151] dark:text-[#D1D5DB]">
          {isInIframe && (
            <div className="rounded-lg border border-[#FDE68A] dark:border-[#78350F] bg-[#FFFBEB] dark:bg-[#2A1E0A] px-3.5 py-2.5 text-xs text-[#92400E] dark:text-[#FCD34D] leading-relaxed">
              Aplikasi sedang dibuka di dalam jendela pratinjau. Buka langsung tautan aplikasi di tab baru <strong>Chrome</strong> (Android/PC) atau <strong>Safari</strong> (iPhone/iPad) agar tombol pemasangan otomatis muncul.
            </div>
          )}

          {(isAndroid || !isIOS) && (
            <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] p-3.5 space-y-1.5">
              <p className="font-semibold text-[#111827] dark:text-[#F3F4F6] flex items-center gap-2 text-xs">
                <Smartphone className="h-4 w-4 text-[#C81E2B]" />
                Android (Chrome / Edge / Samsung Internet)
              </p>
              <ol className="list-decimal list-inside space-y-1 text-xs leading-relaxed text-[#4B5563] dark:text-[#9CA3AF]">
                <li>Buka tautan aplikasi ini di browser <strong>Chrome</strong>.</li>
                <li>Ketuk ikon menu <strong>titik tiga (⋮)</strong> di pojok kanan atas.</li>
                <li>Pilih <strong>Tambahkan ke layar utama</strong> atau <strong>Install aplikasi</strong>.</li>
                <li>Ketuk <strong>Install</strong> — ikon SIMO PSI akan muncul di daftar aplikasi HP Anda.</li>
              </ol>
            </div>
          )}

          {(isIOS || !isAndroid) && (
            <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] p-3.5 space-y-1.5">
              <p className="font-semibold text-[#111827] dark:text-[#F3F4F6] flex items-center gap-2 text-xs">
                <Share className="h-4 w-4 text-[#C81E2B]" />
                iPhone &amp; iPad (Safari)
              </p>
              <ol className="list-decimal list-inside space-y-1 text-xs leading-relaxed text-[#4B5563] dark:text-[#9CA3AF]">
                <li>Pastikan aplikasi dibuka menggunakan browser <strong>Safari</strong>.</li>
                <li>Ketuk tombol <strong>Bagikan (Share)</strong> di bilah bawah layar.</li>
                <li>Gulir ke bawah lalu pilih <strong>Tambahkan ke Layar Utama</strong>.</li>
                <li>Ketuk <strong>Tambah</strong> di pojok kanan atas.</li>
              </ol>
            </div>
          )}

          {!isIOS && !isAndroid && (
            <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] p-3.5 space-y-1.5">
              <p className="font-semibold text-[#111827] dark:text-[#F3F4F6] flex items-center gap-2 text-xs">
                <Monitor className="h-4 w-4 text-[#C81E2B]" />
                Komputer / Laptop (Chrome / Edge)
              </p>
              <p className="text-xs leading-relaxed text-[#4B5563] dark:text-[#9CA3AF]">
                Klik ikon <strong>Install</strong> di sisi kanan bilah alamat browser, atau buka menu browser lalu pilih <strong>Install SIMO PSI</strong>.
              </p>
            </div>
          )}
        </div>
    </Modal>
  );

  return (
    <>
      {trigger}
      {typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode}
    </>
  );
}
