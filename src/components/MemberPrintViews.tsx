import type { AnggotaRecord } from '../shared/schema';
import { formatIndonesianDate } from '../shared/schema';
import { PsiLogo } from './PsiLogo';
import { OfficialLetterhead } from './UiPrimitives';

export function MemberCardPrint({
  member,
  customLogoUrl,
}: {
  member: AnggotaRecord;
  customLogoUrl?: string | null;
}) {
  const dateStr = new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <div className="print-area flex flex-col items-center gap-6 py-4 text-[#111827]">
      <div className="text-center">
        <h2 className="font-display text-base font-bold text-[#111827]">KARTU TANDA ANGGOTA (KTA)</h2>
        <p className="text-xs text-[#4B5563] mt-0.5">
          Ukuran standar CR80 (85,6 × 54 mm) — cetak skala 100% pada kertas A4
        </p>
      </div>

      {/* Front */}
      <div className="flex flex-col items-center gap-1.5">
        <p className="text-[10px] font-medium tracking-wider text-[#6B7280] uppercase">Tampak Depan</p>
        <div className="p-1.5 border border-dashed border-[#9CA3AF]">
          <div className="w-[324px] h-[204px] rounded-[10px] border border-[#D0D5DD] bg-white text-[#111827] overflow-hidden flex flex-col">
            <div className="bg-[#C81E2B] text-white px-3.5 py-2.5 flex items-center gap-2.5">
              <div className="bg-white rounded-md p-1 shrink-0">
                <PsiLogo variant="mark" className="h-7 w-7" forceLight customLogoUrl={customLogoUrl} />
              </div>
              <div className="leading-tight min-w-0">
                <p className="font-display text-[11px] font-bold tracking-wide truncate">PARTAI SOLIDARITAS INDONESIA</p>
                <p className="text-[8.5px] opacity-90 truncate">KARTU TANDA ANGGOTA · DPC KEC. CIKUPA</p>
              </div>
            </div>
            <div className="p-3 flex-1 flex flex-col justify-between">
              <div className="flex items-start justify-between gap-2.5">
                <div className="min-w-0">
                  <p className="text-[8px] text-[#6B7280]">Nama Lengkap</p>
                  <p className="font-display text-sm font-bold leading-snug line-clamp-2 text-[#111827]">{member.namaLengkap}</p>
                  <p className="font-mono text-[11px] text-[#C81E2B] font-semibold mt-0.5">{member.idAnggota}</p>
                </div>
                <div className="h-[64px] w-[50px] rounded border border-[#D0D5DD] bg-[#F8F9FA] flex items-center justify-center text-[8px] text-[#9CA3AF] shrink-0">
                  Foto 3×4
                </div>
              </div>
              <div className="grid grid-cols-2 gap-x-2.5 gap-y-1 text-[10px] pt-1.5 border-t border-[#E4E7EC]">
                <div className="min-w-0">
                  <p className="text-[7.5px] text-[#6B7280]">NIK</p>
                  <p className="font-mono text-[9.5px] truncate">{member.nik || '—'}</p>
                </div>
                <div className="min-w-0">
                  <p className="text-[7.5px] text-[#6B7280]">Desa / Kelurahan</p>
                  <p className="font-semibold text-[9.5px] truncate">{member.desaKelurahan || '—'}</p>
                </div>
                <div className="min-w-0">
                  <p className="text-[7.5px] text-[#6B7280]">Jabatan</p>
                  <p className="font-semibold text-[9.5px] truncate">{member.jabatan || 'Anggota / Kader'}</p>
                </div>
                <div className="min-w-0">
                  <p className="text-[7.5px] text-[#6B7280]">Bergabung</p>
                  <p className="font-mono text-[9.5px] truncate">{formatIndonesianDate(member.tanggalBergabung)}</p>
                </div>
              </div>
              <div className="pt-1 border-t border-[#E4E7EC] flex items-center justify-between text-[7.5px] text-[#6B7280]">
                <span>Kabupaten Tangerang, Banten</span>
                <span>Status: {member.statusKeanggotaan}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Back */}
      <div className="flex flex-col items-center gap-1.5">
        <p className="text-[10px] font-medium tracking-wider text-[#6B7280] uppercase">Tampak Belakang</p>
        <div className="p-1.5 border border-dashed border-[#9CA3AF]">
          <div className="w-[324px] h-[204px] rounded-[10px] border border-[#D0D5DD] bg-white text-[#111827] overflow-hidden flex flex-col">
            <div className="bg-[#111827] text-white text-center py-1.5 text-[8.5px] font-bold tracking-wider">
              KETENTUAN KARTU TANDA ANGGOTA
            </div>
            <ol className="text-[9px] text-[#374151] leading-relaxed px-5 pt-3.5 list-decimal list-outside space-y-1">
              <li>Kartu ini merupakan identitas resmi anggota PSI DPC Kecamatan Cikupa.</li>
              <li>Kartu ini tidak dapat dipindahtangankan kepada pihak lain.</li>
              <li>Apabila menemukan kartu ini, mohon mengembalikannya ke Sekretariat DPC PSI Kecamatan Cikupa.</li>
            </ol>
            <div className="mt-auto px-4 pb-3 flex items-end justify-between">
              <PsiLogo variant="mark" className="h-9 w-9" forceLight customLogoUrl={customLogoUrl} />
              <div className="text-center text-[8px] w-28">
                <p>Cikupa, {dateStr}</p>
                <p className="font-bold">DPC PSI Kec. Cikupa</p>
                <p className="mt-6 border-t border-[#111827] pt-0.5">Ketua / Sekretaris</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function MemberProfilePrint({
  member,
  customLogoUrl,
}: {
  member: AnggotaRecord;
  customLogoUrl?: string | null;
}) {
  const rows: Array<[string, string]> = [
    ['ID Anggota', member.idAnggota],
    ['Nama Lengkap', member.namaLengkap],
    ['NIK', member.nik || '—'],
    ['Jenis Kelamin', member.jenisKelamin || '—'],
    ['Tempat, Tanggal Lahir', `${member.tempatLahir || '—'}, ${formatIndonesianDate(member.tanggalLahir)}`],
    ['Usia', member.umur ? `${member.umur} tahun` : '—'],
    ['Alamat Lengkap', member.alamatLengkap || '—'],
    ['RT / RW', member.rtRw || '—'],
    ['Desa / Kelurahan', member.desaKelurahan || '—'],
    ['No. Telepon / WA', member.noTelepon || '—'],
    ['Email', member.email || '—'],
    ['Jabatan Organisasi', member.jabatan || 'Anggota / Kader'],
    ['Tanggal Bergabung', formatIndonesianDate(member.tanggalBergabung)],
    ['Status Keanggotaan', member.statusKeanggotaan],
    ['Keterangan', member.keterangan || '—'],
  ];

  return (
    <div className="print-area bg-white text-[#111827]">
      <OfficialLetterhead
        title="Profil Data Anggota"
        subtitle={`ID: ${member.idAnggota} · Dicetak: ${new Date().toLocaleDateString('id-ID')}`}
        customLogoUrl={customLogoUrl}
        forceLight
      />
      <table className="w-full text-sm border-collapse border border-[#D0D5DD]">
        <tbody>
          {rows.map(([label, val]) => (
            <tr key={label} className="border-b border-[#D0D5DD]">
              <th className="text-left py-2 px-3 w-52 font-semibold bg-[#F8F9FA] text-[#374151] border-r border-[#D0D5DD]">
                {label}
              </th>
              <td className="py-2 px-3 text-[#111827]">{val}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-10 flex justify-end text-xs text-center text-[#111827]">
        <div className="w-56">
          <p>Cikupa, {new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}</p>
          <p className="mt-1 font-semibold">DPC PSI Kecamatan Cikupa</p>
          <div className="h-16" />
          <p className="border-t border-[#111827] pt-1 font-semibold">Pengurus DPC / Sekretaris</p>
        </div>
      </div>
    </div>
  );
}
