import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { AlertCircle, ExternalLink, RefreshCw } from 'lucide-react';
import { FIREBASE_DATABASE_ID, FIREBASE_PROJECT_ID } from '../lib/firebase';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  rawMessage: string;
}

interface ParsedFirestoreError {
  error?: string;
  operationType?: string;
  path?: string | null;
}

function parseError(raw: string): {
  title: string;
  detail: string;
  quotaUpgradeUrl: string | null;
} {
  let message = raw || 'Terjadi kesalahan tak terduga saat memuat tampilan.';
  let operation = '';
  let path = '';
  try {
    const parsed = JSON.parse(raw) as ParsedFirestoreError;
    if (parsed && typeof parsed.error === 'string') {
      message = parsed.error;
      operation = parsed.operationType ? ` (${parsed.operationType})` : '';
      path = parsed.path ? ` pada ${parsed.path}` : '';
    }
  } catch {
    // plain error message
  }

  const lower = message.toLowerCase();
  if (lower.includes('free daily') && lower.includes('free tier database')) {
    return {
      title: 'Kuota Harian Database Pemilu Tercapai',
      detail:
        'Batas penggunaan harian paket gratis database Firestore telah tercapai. Kuota akan diperbarui kembali besok (tengah malam waktu Pasifik), atau Anda dapat meningkatkan paket database di Firebase Console.',
      quotaUpgradeUrl: `https://console.firebase.google.com/project/${encodeURIComponent(FIREBASE_PROJECT_ID)}/firestore/databases/${encodeURIComponent(FIREBASE_DATABASE_ID)}/data?openUpgradeDialog=true`,
    };
  }
  if (lower.includes('quota exceeded') || lower.includes('resource-exhausted')) {
    return {
      title: 'Kuota Database Sementara Penuh',
      detail:
        'Permintaan ke database Pemilu mencapai batas kuota harian. Silakan coba kembali setelah kuota diperbarui besok (tengah malam waktu Pasifik).',
      quotaUpgradeUrl: 'https://firebase.google.com/pricing#cloud-firestore',
    };
  }
  if (lower.includes('permission-denied') || lower.includes('insufficient permissions')) {
    return {
      title: 'Akses Ditolak',
      detail: `Akun Anda tidak memiliki izin untuk menjalankan tindakan tersebut${operation}${path}. Hubungi Administrator Pemilu jika ini seharusnya dapat diakses.`,
      quotaUpgradeUrl: null,
    };
  }
  return {
    title: 'Terjadi Kendala Aplikasi',
    detail: message,
    quotaUpgradeUrl: null,
  };
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, rawMessage: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, rawMessage: error?.message || String(error) };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('ErrorBoundary caught error:', error, info.componentStack);
  }

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children;
    const { title, detail, quotaUpgradeUrl } = parseError(this.state.rawMessage);
    return (
      <div className="min-h-screen bg-[#F8F9FA] dark:bg-[#0D0F12] flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-6 sm:p-8 space-y-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-[#B91C1C] dark:text-[#F87171] mt-0.5 shrink-0" />
            <div className="space-y-1.5 min-w-0">
              <h1 className="font-display text-lg font-bold text-[#111827] dark:text-[#F3F4F6]">
                {title}
              </h1>
              <p className="text-sm text-[#4B5563] dark:text-[#9CA3AF] leading-relaxed break-words">
                {detail}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-[#C81E2B] hover:bg-[#A51622] text-white inline-flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className="h-4 w-4" />
              Muat Ulang Halaman
            </button>
            {quotaUpgradeUrl && (
              <a
                href={quotaUpgradeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3.5 py-2 text-sm font-medium rounded-lg border border-[#D0D5DD] dark:border-[#343B48] text-[#374151] dark:text-[#F3F4F6] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] inline-flex items-center gap-2"
              >
                <ExternalLink className="h-4 w-4" />
                Info Paket Firestore
              </a>
            )}
          </div>
        </div>
      </div>
    );
  }
}
