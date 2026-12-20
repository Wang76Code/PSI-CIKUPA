import { useEffect, useState } from 'react';
import { AlertCircle, Download, Loader2, Printer, X } from 'lucide-react';
import { formatIndonesianDate } from '../shared/schema';
import { apiRequest } from '../lib/api';
import { downloadPrintDocumentPdf, getDefaultOrientation } from '../lib/exporters';
import type { PageOrientation, PrintDocumentSpec } from '../lib/exporters';
import { printDocumentA4 } from '../lib/print';
import { MemberCardPrint, MemberProfilePrint } from './MemberPrintViews';
import { OfficialLetterhead, btnPrimary, btnSecondary } from './UiPrimitives';

const PREVIEW_ROW_LIMIT = 250;

export function PrintPreviewModal({
  doc,
  customLogoUrl,
  onClose,
  notify,
  sheetsConnected = true,
}: {
  doc: PrintDocumentSpec | null;
  customLogoUrl?: string | null;
  onClose: () => void;
  notify: (type: 'success' | 'error' | 'info', message: string) => void;
  sheetsConnected?: boolean;
}) {
  const [orientation, setOrientation] = useState<PageOrientation>('portrait');
  const [printing, setPrinting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [printBlocked, setPrintBlocked] = useState(false);

  useEffect(() => {
    if (!doc) return;
    setOrientation(getDefaultOrientation(doc));
    setPrintBlocked(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [doc, onClose]);

  if (!doc) return null;

  const canSwitchOrientation = doc.kind === 'table';
  const heading =
    doc.kind === 'table' || doc.kind === 'org-structure'
      ? doc.title
      : doc.kind === 'member-card'
        ? `Kartu Tanda Anggota · ${doc.member.namaLengkap}`
      : doc.kind === 'member-profile'
        ? `Profil Anggota · ${doc.member.namaLengkap}`
        : doc.kind === 'coord-minutes'
          ? `Notulen Rapat · ${doc.meeting.judul}`
          : `Notulen Rapat · ${doc.rapat.judulRapat}`;

  const handlePrint = async () => {
    setPrinting(true);
    setPrintBlocked(false);
    try {
      const result = await printDocumentA4(doc, customLogoUrl, orientation);
      if (result === 'blocked') {
        setPrintBlocked(true);
      }
    } catch {
      setPrintBlocked(true);
    } finally {
      setPrinting(false);
    }
  };

  const handleDownloadPdf = async () => {
    setDownloading(true);
    try {
      await downloadPrintDocumentPdf(doc, customLogoUrl, orientation);
      const source =
        doc.kind === 'table' || doc.kind === 'org-structure'
          ? doc.logSource || 'LAPORAN'
          : doc.kind === 'rapat-notulen' || doc.kind === 'coord-minutes'
            ? 'RAPAT'
            : 'ANGGOTA';
      if (sheetsConnected) {
        apiRequest('/logs/export', {
          method: 'POST',
          body: { sumber: source, format: 'pdf', detail: `${heading} (A4 ${orientation})` },
          skipAuthRedirect: true,
        }).catch(() => {});
      }
      notify('success', 'File PDF A4 berhasil diunduh.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal membuat file PDF.');
    } finally {
      setDownloading(false);
    }
  };

  const todayLong = new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
  const sheetWidthClass = orientation === 'landscape' ? 'max-w-[1060px]' : 'max-w-[794px]';

  return (
    <div
      className="fixed inset-0 z-[65] flex flex-col bg-black/60 p-2 sm:p-5 no-print"
      role="dialog"
      aria-modal="true"
      aria-label={`Pratinjau Cetak A4: ${heading}`}
    >
      <div className="flex flex-col w-full h-full max-w-6xl mx-auto rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] shadow-2xl overflow-hidden">
        {/* Toolbar */}
        <div className="px-4 sm:px-5 py-3 border-b border-[#E4E7EC] dark:border-[#262B35] flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#14171C]">
          <div className="min-w-0">
            <h2 className="font-display text-sm sm:text-base font-semibold text-[#111827] dark:text-[#F3F4F6] truncate">
              Pratinjau Cetak A4 · {heading}
            </h2>
            <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
              Kertas A4 {orientation === 'landscape' ? 'Landscape (297 × 210 mm)' : 'Portrait (210 × 297 mm)'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canSwitchOrientation && (
              <div className="inline-flex rounded-lg border border-[#D0D5DD] dark:border-[#343B48] p-0.5 bg-[#F8F9FA] dark:bg-[#1C2028]">
                <button
                  type="button"
                  onClick={() => setOrientation('portrait')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                    orientation === 'portrait'
                      ? 'bg-white dark:bg-[#14171C] text-[#111827] dark:text-[#F3F4F6] shadow-xs'
                      : 'text-[#4B5563] dark:text-[#9CA3AF]'
                  }`}
                >
                  Portrait
                </button>
                <button
                  type="button"
                  onClick={() => setOrientation('landscape')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                    orientation === 'landscape'
                      ? 'bg-white dark:bg-[#14171C] text-[#111827] dark:text-[#F3F4F6] shadow-xs'
                      : 'text-[#4B5563] dark:text-[#9CA3AF]'
                  }`}
                >
                  Landscape
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={handlePrint}
              disabled={printing || downloading}
              className={btnSecondary}
            >
              {printing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
              Cetak A4
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={downloading || printing}
              className={btnPrimary}
            >
              {downloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              Download PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028]"
              aria-label="Tutup pratinjau cetak"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Sandboxed print fallback notice */}
        {printBlocked && (
          <div className="px-4 sm:px-5 py-2.5 bg-[#FFFBEB] dark:bg-[#2B2110] border-b border-[#FDE68A] dark:border-[#78350F] flex flex-wrap items-center justify-between gap-2 text-xs text-[#92400E] dark:text-[#FDE68A]">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>
                Dialog cetak browser diblokir oleh jendela pratinjau tersemat. Gunakan tombol <strong>Download PDF</strong> untuk menyimpan dokumen A4 lalu cetak dari perangkat Anda.
              </span>
            </div>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={downloading}
              className="font-semibold underline whitespace-nowrap"
            >
              Unduh PDF sekarang
            </button>
          </div>
        )}

        {/* Paper preview stage */}
        <div className="flex-1 overflow-auto bg-[#E4E7EC]/75 dark:bg-[#0B0D10] p-4 sm:p-8">
          <div className={`${sheetWidthClass} mx-auto bg-white text-[#111827] border border-[#D0D5DD] shadow-sm p-6 sm:p-10 min-h-[600px]`}>
            {doc.kind === 'member-card' && (
              <MemberCardPrint member={doc.member} customLogoUrl={customLogoUrl} />
            )}

            {doc.kind === 'member-profile' && (
              <MemberProfilePrint member={doc.member} customLogoUrl={customLogoUrl} />
            )}

            {doc.kind === 'table' && (
              <>
                <OfficialLetterhead
                  title={doc.title}
                  subtitle={`${doc.subtitle ? `${doc.subtitle} · ` : ''}${doc.rows.length} baris · Dicetak ${new Date().toLocaleDateString('id-ID')}`}
                  customLogoUrl={customLogoUrl}
                  forceLight
                />
                {doc.summaryItems && doc.summaryItems.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mb-5">
                    {doc.summaryItems.map((item) => (
                      <div key={item.label} className="rounded border border-[#E4E7EC] bg-[#F8F9FA] px-3 py-2">
                        <p className="text-[11px] text-[#4B5563]">{item.label}</p>
                        <p className="font-mono text-base font-bold text-[#111827] tabular-nums mt-0.5">{item.value}</p>
                      </div>
                    ))}
                  </div>
                )}
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px] text-left border-collapse border border-[#D0D5DD]">
                    <thead>
                      <tr className="bg-[#C81E2B] text-white">
                        {doc.columns.map((c) => (
                          <th key={c} className="px-2 py-1.5 font-semibold border border-[#A51622] align-top">
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {doc.rows.length === 0 ? (
                        <tr>
                          <td colSpan={Math.max(1, doc.columns.length)} className="px-3 py-6 text-center text-[#6B7280]">
                            Tidak ada data untuk ditampilkan.
                          </td>
                        </tr>
                      ) : (
                        doc.rows.slice(0, PREVIEW_ROW_LIMIT).map((row, rIdx) => (
                          <tr key={rIdx} className={rIdx % 2 === 1 ? 'bg-[#F8F9FA]' : 'bg-white'}>
                            {row.map((cell, cIdx) => (
                              <td key={cIdx} className="px-2 py-1.5 border border-[#D0D5DD] text-[#111827] align-top break-words">
                                {String(cell ?? '')}
                              </td>
                            ))}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                {doc.rows.length > PREVIEW_ROW_LIMIT && (
                  <p className="text-[11px] text-[#4B5563] mt-2">
                    Pratinjau menampilkan {PREVIEW_ROW_LIMIT} dari {doc.rows.length.toLocaleString('id-ID')} baris. Seluruh {doc.rows.length.toLocaleString('id-ID')} baris akan disertakan saat dicetak atau diunduh ke PDF.
                  </p>
                )}
                {doc.showSignature !== false && (
                  <div className="mt-10 flex justify-end text-xs text-center text-[#111827]">
                    <div className="w-56">
                      <p>Cikupa, {todayLong}</p>
                      <p className="mt-0.5 font-semibold">DPC PSI Kecamatan Cikupa</p>
                      <div className="h-14" />
                      <p className="border-t border-[#111827] pt-1 font-semibold">
                        {doc.signatureRole || 'Ketua / Sekretaris DPC'}
                      </p>
                    </div>
                  </div>
                )}
              </>
            )}

            {doc.kind === 'org-structure' && (
              <>
                <OfficialLetterhead
                  title={doc.title}
                  subtitle={`${doc.subtitle ? `${doc.subtitle} · ` : ''}Dicetak ${new Date().toLocaleDateString('id-ID')}`}
                  customLogoUrl={customLogoUrl}
                  forceLight
                />
                <div className="space-y-5">
                  {doc.groups.map((g, gIdx) =>
                    g.members.length === 0 ? null : (
                      <section key={g.heading || gIdx}>
                        {g.heading && (
                          <h3 className="font-display text-sm font-bold text-[#C81E2B] pb-1 mb-2.5 border-b border-[#E4E7EC]">
                            {g.heading}
                          </h3>
                        )}
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          {g.members.map((p, mIdx) => (
                            <div key={`${p.idAnggota}-${mIdx}`} className="rounded border border-[#D0D5DD] border-t-2 border-t-[#C81E2B] p-3">
                              <p className="text-[11px] font-bold text-[#C81E2B]">{p.jabatan || 'Pengurus'}</p>
                              <p className="font-display text-sm font-bold text-[#111827] mt-0.5">{p.namaLengkap}</p>
                              <p className="font-mono text-[10.5px] text-[#4B5563] mt-1">{p.idAnggota}</p>
                              {(p.desaKelurahan || p.noTelepon) && (
                                <p className="text-[10.5px] text-[#4B5563] mt-0.5">
                                  {[p.desaKelurahan, p.noTelepon].filter(Boolean).join(' · ')}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      </section>
                    ),
                  )}
                </div>
                {doc.showSignature !== false && (
                  <div className="mt-10 flex justify-end text-xs text-center text-[#111827]">
                    <div className="w-56">
                      <p>Cikupa, {todayLong}</p>
                      <p className="mt-0.5 font-semibold">DPC PSI Kecamatan Cikupa</p>
                      <div className="h-14" />
                      <p className="border-t border-[#111827] pt-1 font-semibold">
                        {doc.signatureRole || 'Ketua / Sekretaris DPC'}
                      </p>
                    </div>
                  </div>
                )}
              </>
            )}

            {doc.kind === 'rapat-notulen' && (
              <>
                <OfficialLetterhead
                  title="Berita Acara & Notulen Rapat"
                  subtitle={`${doc.rapat.idRapat} · Dicetak ${new Date().toLocaleDateString('id-ID')}`}
                  customLogoUrl={customLogoUrl}
                  forceLight
                />
                <table className="w-full text-xs border-collapse border border-[#D0D5DD] mb-6">
                  <tbody>
                    <tr>
                      <th className="bg-[#F8F9FA] text-[#374151] font-semibold px-3 py-2 border border-[#D0D5DD] text-left w-32">Judul Rapat</th>
                      <td className="px-3 py-2 border border-[#D0D5DD] font-medium">{doc.rapat.judulRapat}</td>
                      <th className="bg-[#F8F9FA] text-[#374151] font-semibold px-3 py-2 border border-[#D0D5DD] text-left w-32">ID Rapat</th>
                      <td className="px-3 py-2 border border-[#D0D5DD] font-mono">{doc.rapat.idRapat}</td>
                    </tr>
                    <tr>
                      <th className="bg-[#F8F9FA] text-[#374151] font-semibold px-3 py-2 border border-[#D0D5DD] text-left">Jenis Rapat</th>
                      <td className="px-3 py-2 border border-[#D0D5DD]">{doc.rapat.jenisRapat}</td>
                      <th className="bg-[#F8F9FA] text-[#374151] font-semibold px-3 py-2 border border-[#D0D5DD] text-left">Status</th>
                      <td className="px-3 py-2 border border-[#D0D5DD]">{doc.rapat.statusRapat}</td>
                    </tr>
                    <tr>
                      <th className="bg-[#F8F9FA] text-[#374151] font-semibold px-3 py-2 border border-[#D0D5DD] text-left">Tanggal / Waktu</th>
                      <td className="px-3 py-2 border border-[#D0D5DD]">
                        {formatIndonesianDate(doc.rapat.tanggal)}{doc.rapat.waktu ? ` · ${doc.rapat.waktu}` : ''}
                      </td>
                      <th className="bg-[#F8F9FA] text-[#374151] font-semibold px-3 py-2 border border-[#D0D5DD] text-left">Tingkat / Wilayah</th>
                      <td className="px-3 py-2 border border-[#D0D5DD]">
                        {doc.rapat.tingkat}{doc.rapat.desaKelurahan && doc.rapat.desaKelurahan !== 'SEMUA' ? ` · ${doc.rapat.desaKelurahan}` : ''}
                      </td>
                    </tr>
                    <tr>
                      <th className="bg-[#F8F9FA] text-[#374151] font-semibold px-3 py-2 border border-[#D0D5DD] text-left">Tempat</th>
                      <td className="px-3 py-2 border border-[#D0D5DD]">{doc.rapat.tempat || '—'}</td>
                      <th className="bg-[#F8F9FA] text-[#374151] font-semibold px-3 py-2 border border-[#D0D5DD] text-left">Penanggung Jawab</th>
                      <td className="px-3 py-2 border border-[#D0D5DD]">{doc.rapat.penanggungJawab || '—'}</td>
                    </tr>
                  </tbody>
                </table>
                <div className="space-y-5 text-sm">
                  {[
                    ['I. Agenda Rapat', doc.rapat.agenda || '—'],
                    ['II. Hasil / Keputusan Rapat', doc.rapat.hasilRapat || '—'],
                    ['III. Notulen / Catatan Rapat', doc.rapat.notulen || '—'],
                  ].map(([secTitle, secBody]) => (
                    <section key={secTitle}>
                      <h3 className="font-display text-xs font-bold text-[#C81E2B] pb-1 mb-2 border-b border-[#E4E7EC]">
                        {secTitle}
                      </h3>
                      <p className="whitespace-pre-wrap text-xs sm:text-sm leading-relaxed text-[#111827]">{secBody}</p>
                    </section>
                  ))}
                </div>
                <div className="mt-12 flex justify-end text-xs text-center text-[#111827]">
                  <div className="w-60">
                    <p>Cikupa, {todayLong}</p>
                    <p className="mt-0.5 font-semibold">DPC PSI Kecamatan Cikupa</p>
                    <div className="h-14" />
                    <p className="border-t border-[#111827] pt-1 font-semibold">
                      {doc.rapat.penanggungJawab ? `${doc.rapat.penanggungJawab} / Notulis` : 'Pimpinan Rapat / Sekretaris'}
                    </p>
                  </div>
                </div>
              </>
            )}

            {doc.kind === 'coord-minutes' && (
              <>
                <OfficialLetterhead
                  title="NOTULEN & HASIL KEPUTUSAN RAPAT"
                  subtitle={`${doc.meeting.nomorAgenda} · ${doc.meeting.judul}`}
                  customLogoUrl={customLogoUrl}
                  forceLight
                />
                <table className="w-full text-xs border-collapse border border-[#D0D5DD] mb-5">
                  <tbody>
                    <tr>
                      <th className="bg-[#F8F9FA] text-[#374151] font-semibold px-3 py-2 border border-[#D0D5DD] text-left w-32">No. Agenda</th>
                      <td className="px-3 py-2 border border-[#D0D5DD] font-mono">{doc.meeting.nomorAgenda}</td>
                      <th className="bg-[#F8F9FA] text-[#374151] font-semibold px-3 py-2 border border-[#D0D5DD] text-left w-32">Status</th>
                      <td className="px-3 py-2 border border-[#D0D5DD] font-semibold">{doc.minutes.status}</td>
                    </tr>
                    <tr>
                      <th className="bg-[#F8F9FA] text-[#374151] font-semibold px-3 py-2 border border-[#D0D5DD] text-left">Tanggal / Waktu</th>
                      <td className="px-3 py-2 border border-[#D0D5DD]">{formatIndonesianDate(doc.meeting.tanggal)} · {doc.meeting.jamMulai} WIB</td>
                      <th className="bg-[#F8F9FA] text-[#374151] font-semibold px-3 py-2 border border-[#D0D5DD] text-left">Lokasi</th>
                      <td className="px-3 py-2 border border-[#D0D5DD]">{doc.meeting.lokasi}</td>
                    </tr>
                    <tr>
                      <th className="bg-[#F8F9FA] text-[#374151] font-semibold px-3 py-2 border border-[#D0D5DD] text-left">Pimpinan</th>
                      <td className="px-3 py-2 border border-[#D0D5DD]">{doc.meeting.pimpinanNama || '—'}</td>
                      <th className="bg-[#F8F9FA] text-[#374151] font-semibold px-3 py-2 border border-[#D0D5DD] text-left">Notulis</th>
                      <td className="px-3 py-2 border border-[#D0D5DD]">{doc.minutes.notulisName || doc.meeting.notulisNama || '—'}</td>
                    </tr>
                  </tbody>
                </table>
                <div className="space-y-4 text-sm">
                  {([
                    ['I. Pembukaan', doc.minutes.pembukaan],
                    ['II. Pokok Pembahasan', doc.minutes.pokokPembahasan],
                    ['III. Penyampaian Laporan', doc.minutes.penyampaianLaporan],
                    ['IV. Masukan Peserta', doc.minutes.masukanPeserta],
                    ['V. Kesimpulan', doc.minutes.kesimpulan],
                    ['VI. Keputusan Rapat', doc.minutes.keputusanRingkas],
                    ['VII. Penanggung Jawab Utama', doc.minutes.penanggungJawab],
                    ['VIII. Catatan Tambahan', doc.minutes.catatanTambahan],
                  ] as Array<[string, string]>).map(([secTitle, secBody]) => (
                    <section key={secTitle}>
                      <h3 className="font-display text-xs font-bold text-[#C81E2B] pb-1 mb-1.5 border-b border-[#E4E7EC]">
                        {secTitle}
                      </h3>
                      <p className="whitespace-pre-wrap text-xs leading-relaxed text-[#111827]">{secBody || '—'}</p>
                    </section>
                  ))}
                </div>
                {doc.decisions && doc.decisions.length > 0 && (
                  <div className="mt-5">
                    <h3 className="font-display text-xs font-bold text-[#C81E2B] pb-1 mb-2 border-b border-[#E4E7EC]">
                      IX. Daftar Keputusan & Target Penyelesaian
                    </h3>
                    <table className="w-full text-xs border-collapse border border-[#D0D5DD]">
                      <thead>
                        <tr className="bg-[#C81E2B] text-white">
                          <th className="px-2 py-1.5 border text-left">Nomor</th>
                          <th className="px-2 py-1.5 border text-left">Keputusan</th>
                          <th className="px-2 py-1.5 border text-left">PJ</th>
                          <th className="px-2 py-1.5 border text-left">Target</th>
                        </tr>
                      </thead>
                      <tbody>
                        {doc.decisions.map((d) => (
                          <tr key={d.id}>
                            <td className="px-2 py-1.5 border font-mono">{d.nomorKeputusan}</td>
                            <td className="px-2 py-1.5 border">{d.isiKeputusan}</td>
                            <td className="px-2 py-1.5 border">{d.penanggungJawab || '—'}</td>
                            <td className="px-2 py-1.5 border font-mono">{d.targetPenyelesaian || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <div className="mt-10 flex items-end justify-between text-xs text-center text-[#111827]">
                  <div className="w-48">
                    <p className="font-semibold">Notulis Rapat,</p>
                    <div className="h-14" />
                    <p className="border-t border-[#111827] pt-1 font-semibold">{doc.minutes.notulisName || doc.meeting.notulisNama || 'Notulis'}</p>
                  </div>
                  {doc.qrDataUrl && (
                    <div className="flex flex-col items-center">
                      <img src={doc.qrDataUrl} alt="QR Absensi" className="w-20 h-20" />
                      <span className="text-[10px] text-[#6B7280]">QR Absensi</span>
                    </div>
                  )}
                  <div className="w-52">
                    <p>Cikupa, {todayLong}</p>
                    <p className="font-semibold">Pimpinan Rapat / Pengesah,</p>
                    <div className="h-14" />
                    <p className="border-t border-[#111827] pt-1 font-semibold">{doc.minutes.disahkanOlehName || doc.meeting.pimpinanNama || 'Pimpinan Rapat'}</p>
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
