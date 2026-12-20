import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Download, QrCode, RefreshCw } from 'lucide-react';
import type { MeetingDoc } from '../shared/coordinationSchema';
import { Modal } from './UiPrimitives';

export function buildMeetingCheckInUrl(meeting: MeetingDoc): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/?checkin=${encodeURIComponent(meeting.id)}&code=${encodeURIComponent(meeting.qrToken)}`;
}

export function QrAttendanceModal({
  open,
  meeting,
  onClose,
  onSelfCheckIn,
  selfCheckInBusy,
}: {
  open: boolean;
  meeting: MeetingDoc | null;
  onClose: () => void;
  onSelfCheckIn?: (meeting: MeetingDoc) => Promise<void> | void;
  selfCheckInBusy?: boolean;
}) {
  const [dataUrl, setDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const checkInUrl = meeting ? buildMeetingCheckInUrl(meeting) : '';

  useEffect(() => {
    if (!open || !meeting || !checkInUrl) {
      setDataUrl('');
      return;
    }
    let active = true;
    QRCode.toDataURL(checkInUrl, {
      width: 320,
      margin: 2,
      color: { dark: '#111827', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [open, meeting, checkInUrl]);

  if (!meeting) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(checkInUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownloadQr = () => {
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `QR-Absensi-${meeting.nomorAgenda.replace(/[^a-zA-Z0-9_-]/g, '_')}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="QR Code Absensi Digital"
      subtitle={`${meeting.nomorAgenda} · ${meeting.judul}`}
      maxWidth="max-w-md"
      footer={
        <div className="flex items-center justify-between w-full gap-2">
          <button
            type="button"
            onClick={handleDownloadQr}
            disabled={!dataUrl}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-[#343B48] text-xs font-medium text-[#374151] dark:text-[#D1D5DB] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] disabled:opacity-50 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Unduh PNG
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-[#C81E2B] hover:bg-[#A61722] text-white text-xs font-semibold cursor-pointer"
          >
            Selesai
          </button>
        </div>
      }
    >
      <div className="flex flex-col items-center text-center space-y-4">
        <div className="p-4 rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white">
          {dataUrl ? (
            <img src={dataUrl} alt={`QR Code absensi ${meeting.judul}`} className="w-56 h-56 mx-auto" />
          ) : (
            <div className="w-56 h-56 flex items-center justify-center text-xs text-[#6B7280]">
              <RefreshCw className="h-5 w-5 animate-spin mr-2" /> Membuat QR Code...
            </div>
          )}
        </div>

        <div className="space-y-1">
          <p className="font-semibold text-sm text-[#111827] dark:text-[#F3F4F6]">{meeting.judul}</p>
          <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
            {meeting.tanggal} · {meeting.jamMulai}{meeting.jamSelesai ? ` - ${meeting.jamSelesai}` : ''} WIB · {meeting.lokasi}
          </p>
          <p className="text-[11px] font-mono text-[#6B7280] dark:text-[#9CA3AF]">
            Kode Verifikasi: {meeting.qrToken.slice(0, 10).toUpperCase()}
          </p>
        </div>

        <div className="w-full flex items-center gap-2 p-2 rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-[#F8F9FA] dark:bg-[#0D0F12]">
          <QrCode className="h-4 w-4 text-[#C81E2B] shrink-0" />
          <input
            type="text"
            readOnly
            value={checkInUrl}
            className="flex-1 bg-transparent text-[11px] font-mono text-[#374151] dark:text-[#D1D5DB] focus:outline-none truncate"
          />
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#14171C] text-[11px] font-medium text-[#374151] dark:text-[#D1D5DB] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] shrink-0 cursor-pointer"
          >
            {copied ? <Check className="h-3 w-3 text-[#15803D]" /> : <Copy className="h-3 w-3" />}
            {copied ? 'Disalin' : 'Salin'}
          </button>
        </div>

        {onSelfCheckIn && (
          <button
            type="button"
            disabled={selfCheckInBusy}
            onClick={() => onSelfCheckIn(meeting)}
            className="w-full py-2 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
          >
            {selfCheckInBusy ? 'Mencatat kehadiran...' : 'Check-In Sekarang (QR Code)'}
          </button>
        )}

        <p className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
          Peserta dapat memindai QR Code ini dengan kamera HP setelah masuk menggunakan akun Google terverifikasi untuk mencatat kehadiran secara otomatis.
        </p>
      </div>
    </Modal>
  );
}
