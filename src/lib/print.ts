import { formatIndonesianDate } from '../shared/schema';
import { getDefaultOrientation, loadLogoPngDataUrl } from './exporters';
import type { PageOrientation, PrintDocumentSpec } from './exporters';

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function buildPrintStyles(orientation: PageOrientation): string {
  return `
    @page { size: A4 ${orientation}; margin: 12mm; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #111827;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      font-size: 11px;
      line-height: 1.4;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .lh { border-bottom: 2px solid #C81E2B; padding-bottom: 8px; margin-bottom: 12px; }
    .lh-top { display: flex; align-items: center; gap: 12px; }
    .lh-logo { width: 48px; height: 45px; object-fit: contain; flex-shrink: 0; }
    .lh-party { color: #C81E2B; font-weight: 700; font-size: 12px; letter-spacing: 0.03em; margin: 0; }
    .lh-dpc { color: #111827; font-weight: 700; font-size: 14px; margin: 1px 0; }
    .lh-sub { color: #4B5563; font-size: 10px; margin: 0; }
    .doc-title-row { margin-top: 8px; padding-top: 6px; border-top: 1px solid #E4E7EC; display: flex; justify-content: space-between; align-items: baseline; gap: 12px; flex-wrap: wrap; }
    .doc-title { font-size: 15px; font-weight: 700; margin: 0; color: #111827; }
    .doc-meta { font-size: 9.5px; color: #4B5563; margin: 0; }
    .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 12px; }
    .kpi-box { background: #F8F9FA; border: 1px solid #E4E7EC; border-radius: 4px; padding: 6px 8px; }
    .kpi-label { font-size: 9px; color: #4B5563; margin: 0; }
    .kpi-val { font-size: 14px; font-weight: 700; color: #111827; margin: 2px 0 0; font-variant-numeric: tabular-nums; }
    table { width: 100%; border-collapse: collapse; font-size: ${orientation === 'landscape' ? '9px' : '9.8px'}; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; page-break-inside: avoid; }
    th, td { border: 1px solid #D0D5DD; padding: 4px 6px; text-align: left; vertical-align: top; word-break: break-word; }
    thead th { background: #C81E2B; color: #ffffff; font-weight: 700; border-color: #A51622; }
    tbody tr:nth-child(even) td { background: #F8F9FA; }
    .meta-table th { background: #F8F9FA; color: #374151; font-weight: 600; width: 28%; }
    .meta-table td { background: #ffffff !important; }
    .meta-grid th { background: #F8F9FA; color: #374151; font-weight: 600; width: 18%; }
    .meta-grid td { background: #ffffff !important; width: 32%; }
    .sec { margin-top: 14px; break-inside: avoid; }
    .sec-h { font-size: 11px; font-weight: 700; color: #C81E2B; border-bottom: 1px solid #E4E7EC; padding-bottom: 3px; margin: 0 0 6px; }
    .sec-p { margin: 0; white-space: pre-wrap; font-size: 10.5px; color: #111827; }
    .group { margin-bottom: 14px; break-inside: avoid; }
    .group-h { font-size: 11.5px; font-weight: 700; color: #C81E2B; border-bottom: 1px solid #E4E7EC; padding-bottom: 3px; margin: 0 0 8px; }
    .card-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
    .org-card { border: 1px solid #D0D5DD; border-top: 3px solid #C81E2B; border-radius: 4px; padding: 7px 9px; break-inside: avoid; }
    .org-role { font-size: 8.8px; font-weight: 700; color: #C81E2B; margin: 0; }
    .org-name { font-size: 11px; font-weight: 700; color: #111827; margin: 2px 0; }
    .org-sub { font-size: 8.5px; color: #4B5563; margin: 1px 0 0; }
    .sig-wrap { margin-top: 24px; display: flex; justify-content: flex-end; break-inside: avoid; }
    .sig-box { width: 200px; text-align: center; font-size: 10px; }
    .sig-box p { margin: 0; }
    .sig-org { font-weight: 700; margin-top: 2px !important; }
    .sig-line { margin-top: 52px !important; border-top: 1px solid #111827; padding-top: 3px; font-weight: 700; }
    .kta-page { display: flex; flex-direction: column; align-items: center; gap: 10mm; padding-top: 8mm; }
    .kta-caption { text-align: center; margin: 0; }
    .kta-caption h1 { font-size: 14px; margin: 0; }
    .kta-caption p { font-size: 9.5px; color: #4B5563; margin: 2px 0 0; }
    .kta-slot-lbl { font-size: 8.5px; color: #6B7280; letter-spacing: 0.06em; text-align: center; margin: 0 0 2.5mm; }
    .kta-trim { border: 0.6pt dashed #9CA3AF; padding: 1.5mm; display: inline-block; }
    .kta { width: 85.6mm; height: 54mm; border: 0.7pt solid #D0D5DD; border-radius: 2.5mm; overflow: hidden; background: #ffffff; display: flex; flex-direction: column; }
    .kta-hd { background: #C81E2B; color: #ffffff; padding: 2.2mm 3.5mm; display: flex; align-items: center; gap: 2.5mm; height: 13.5mm; }
    .kta-badge { background: #ffffff; border-radius: 1.2mm; padding: 0.7mm; width: 9.2mm; height: 8.8mm; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
    .kta-badge img { width: 100%; height: 100%; object-fit: contain; }
    .kta-hd-t { font-size: 7.5pt; font-weight: 700; margin: 0; line-height: 1.15; }
    .kta-hd-s { font-size: 5.8pt; margin: 0.4mm 0 0; opacity: 0.95; }
    .kta-bd { padding: 2.8mm 3.8mm 2mm; flex: 1; display: flex; flex-direction: column; justify-content: space-between; }
    .kta-top { display: flex; justify-content: space-between; gap: 2.5mm; }
    .kta-lbl { font-size: 5pt; color: #6B7280; margin: 0; }
    .kta-name { font-size: 8.8pt; font-weight: 700; margin: 0.4mm 0 0; line-height: 1.15; color: #111827; }
    .kta-id { font-size: 7pt; font-weight: 700; color: #C81E2B; font-family: monospace; margin: 0.8mm 0 0; }
    .kta-photo { width: 14mm; height: 17.5mm; border: 0.5pt solid #D0D5DD; background: #F8F9FA; display: flex; align-items: center; justify-content: center; font-size: 5.2pt; color: #9CA3AF; text-align: center; flex-shrink: 0; }
    .kta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1.5mm 3mm; border-top: 0.5pt solid #E4E7EC; padding-top: 1.5mm; }
    .kta-val { font-size: 6.4pt; font-weight: 700; color: #111827; margin: 0.2mm 0 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .kta-ft { border-top: 0.5pt solid #E4E7EC; padding-top: 1mm; display: flex; justify-content: space-between; font-size: 5.2pt; color: #6B7280; }
    .kta-back-hd { background: #111827; color: #ffffff; text-align: center; font-size: 6pt; font-weight: 700; padding: 1.8mm 2mm; letter-spacing: 0.04em; }
    .kta-rules { font-size: 6pt; color: #374151; margin: 3mm 4mm 0; padding-left: 3.5mm; line-height: 1.35; }
    .kta-rules li { margin-bottom: 1.2mm; }
    .kta-back-ft { margin: auto 4mm 2.5mm; display: flex; justify-content: space-between; align-items: flex-end; }
    .kta-back-logo { width: 11mm; height: 10mm; object-fit: contain; }
    .kta-back-sig { text-align: center; font-size: 5.5pt; width: 30mm; }
    .kta-back-sig p { margin: 0; }
    .kta-back-sig .line { margin-top: 7mm; border-top: 0.5pt solid #111827; padding-top: 0.6mm; }
    .empty-cell { text-align: center; color: #6B7280; padding: 14px; }
  `;
}

function appendLetterhead(doc: Document, root: HTMLElement, logoPng: string | null, title: string, subtitle?: string): void {
  const lh = el(doc, 'div', 'lh');
  const top = el(doc, 'div', 'lh-top');
  if (logoPng) {
    const img = el(doc, 'img', 'lh-logo');
    img.src = logoPng;
    img.alt = 'Logo PSI';
    top.appendChild(img);
  }
  const txt = el(doc, 'div');
  txt.appendChild(el(doc, 'p', 'lh-party', 'PARTAI SOLIDARITAS INDONESIA (PSI)'));
  txt.appendChild(el(doc, 'p', 'lh-dpc', 'DEWAN PENGURUS CABANG (DPC) KECAMATAN CIKUPA'));
  txt.appendChild(el(doc, 'p', 'lh-sub', 'Kabupaten Tangerang, Provinsi Banten · Partai Super Tbk.'));
  top.appendChild(txt);
  lh.appendChild(top);

  const row = el(doc, 'div', 'doc-title-row');
  row.appendChild(el(doc, 'h1', 'doc-title', title));
  const stamp = `Dicetak: ${new Date().toLocaleString('id-ID')}`;
  row.appendChild(el(doc, 'p', 'doc-meta', subtitle ? `${subtitle} · ${stamp}` : stamp));
  lh.appendChild(row);
  root.appendChild(lh);
}

function appendSignature(doc: Document, root: HTMLElement, roleLabel = 'Ketua / Sekretaris DPC'): void {
  const wrap = el(doc, 'div', 'sig-wrap');
  const box = el(doc, 'div', 'sig-box');
  const dateStr = new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
  box.appendChild(el(doc, 'p', undefined, `Cikupa, ${dateStr}`));
  box.appendChild(el(doc, 'p', 'sig-org', 'DPC PSI Kecamatan Cikupa'));
  box.appendChild(el(doc, 'p', 'sig-line', roleLabel));
  wrap.appendChild(box);
  root.appendChild(wrap);
}

function populateDocument(
  doc: Document,
  spec: PrintDocumentSpec,
  logoPng: string | null,
): void {
  const body = doc.body;
  body.textContent = '';

  if (spec.kind === 'table') {
    appendLetterhead(doc, body, logoPng, spec.title, spec.subtitle);

    if (spec.summaryItems && spec.summaryItems.length > 0) {
      const grid = el(doc, 'div', 'kpi-grid');
      for (const item of spec.summaryItems) {
        const box = el(doc, 'div', 'kpi-box');
        box.appendChild(el(doc, 'p', 'kpi-label', item.label));
        box.appendChild(el(doc, 'p', 'kpi-val', String(item.value)));
        grid.appendChild(box);
      }
      body.appendChild(grid);
    }

    const table = el(doc, 'table');
    const thead = el(doc, 'thead');
    const htr = el(doc, 'tr');
    for (const c of spec.columns) htr.appendChild(el(doc, 'th', undefined, c));
    thead.appendChild(htr);
    table.appendChild(thead);

    const tbody = el(doc, 'tbody');
    if (spec.rows.length === 0) {
      const tr = el(doc, 'tr');
      const td = el(doc, 'td', 'empty-cell', 'Tidak ada data untuk ditampilkan.');
      td.colSpan = Math.max(1, spec.columns.length);
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      for (const row of spec.rows) {
        const tr = el(doc, 'tr');
        for (const cell of row) tr.appendChild(el(doc, 'td', undefined, String(cell ?? '')));
        tbody.appendChild(tr);
      }
    }
    table.appendChild(tbody);
    body.appendChild(table);

    if (spec.showSignature !== false) appendSignature(doc, body, spec.signatureRole);
    return;
  }

  if (spec.kind === 'org-structure') {
    appendLetterhead(doc, body, logoPng, spec.title, spec.subtitle);
    for (const g of spec.groups) {
      if (g.members.length === 0) continue;
      const sec = el(doc, 'div', 'group');
      if (g.heading) sec.appendChild(el(doc, 'h2', 'group-h', g.heading));
      const grid = el(doc, 'div', 'card-grid');
      for (const p of g.members) {
        const card = el(doc, 'div', 'org-card');
        card.appendChild(el(doc, 'p', 'org-role', p.jabatan || 'Pengurus'));
        card.appendChild(el(doc, 'p', 'org-name', p.namaLengkap || '—'));
        card.appendChild(el(doc, 'p', 'org-sub', p.idAnggota || '—'));
        const extra = [p.desaKelurahan, p.noTelepon].filter(Boolean).join(' · ');
        if (extra) card.appendChild(el(doc, 'p', 'org-sub', extra));
        grid.appendChild(card);
      }
      sec.appendChild(grid);
      body.appendChild(sec);
    }
    if (spec.showSignature !== false) appendSignature(doc, body, spec.signatureRole);
    return;
  }

  if (spec.kind === 'member-card') {
    const m = spec.member;
    const wrap = el(doc, 'div', 'kta-page');
    const cap = el(doc, 'div', 'kta-caption');
    cap.appendChild(el(doc, 'h1', undefined, 'KARTU TANDA ANGGOTA (KTA)'));
    cap.appendChild(el(doc, 'p', undefined, 'Ukuran Standar CR80 (85,6 × 54 mm) — Skala Cetak 100% pada Kertas A4'));
    wrap.appendChild(cap);

    // Front
    const fSlot = el(doc, 'div');
    fSlot.appendChild(el(doc, 'p', 'kta-slot-lbl', 'TAMPAK DEPAN'));
    const fTrim = el(doc, 'div', 'kta-trim');
    const front = el(doc, 'div', 'kta');
    const hd = el(doc, 'div', 'kta-hd');
    const badge = el(doc, 'div', 'kta-badge');
    if (logoPng) {
      const img = el(doc, 'img');
      img.src = logoPng;
      img.alt = 'Logo PSI';
      badge.appendChild(img);
    }
    hd.appendChild(badge);
    const hdTxt = el(doc, 'div');
    hdTxt.appendChild(el(doc, 'p', 'kta-hd-t', 'PARTAI SOLIDARITAS INDONESIA'));
    hdTxt.appendChild(el(doc, 'p', 'kta-hd-s', 'KARTU TANDA ANGGOTA · DPC KEC. CIKUPA'));
    hd.appendChild(hdTxt);
    front.appendChild(hd);

    const bd = el(doc, 'div', 'kta-bd');
    const top = el(doc, 'div', 'kta-top');
    const info = el(doc, 'div');
    info.appendChild(el(doc, 'p', 'kta-lbl', 'Nama Lengkap'));
    info.appendChild(el(doc, 'p', 'kta-name', m.namaLengkap || '—'));
    info.appendChild(el(doc, 'p', 'kta-id', m.idAnggota || '—'));
    top.appendChild(info);
    top.appendChild(el(doc, 'div', 'kta-photo', 'Foto 3×4'));
    bd.appendChild(top);

    const grid = el(doc, 'div', 'kta-grid');
    const items: Array<[string, string]> = [
      ['NIK', m.nik || '—'],
      ['Desa / Kelurahan', m.desaKelurahan || '—'],
      ['Jabatan', m.jabatan || 'Anggota / Kader'],
      ['Bergabung', formatIndonesianDate(m.tanggalBergabung)],
    ];
    for (const [l, v] of items) {
      const cell = el(doc, 'div');
      cell.appendChild(el(doc, 'p', 'kta-lbl', l));
      cell.appendChild(el(doc, 'p', 'kta-val', v));
      grid.appendChild(cell);
    }
    bd.appendChild(grid);

    const ft = el(doc, 'div', 'kta-ft');
    ft.appendChild(el(doc, 'span', undefined, 'Kabupaten Tangerang, Banten'));
    ft.appendChild(el(doc, 'span', undefined, `Status: ${m.statusKeanggotaan}`));
    bd.appendChild(ft);

    front.appendChild(bd);
    fTrim.appendChild(front);
    fSlot.appendChild(fTrim);
    wrap.appendChild(fSlot);

    // Back
    const bSlot = el(doc, 'div');
    bSlot.appendChild(el(doc, 'p', 'kta-slot-lbl', 'TAMPAK BELAKANG'));
    const bTrim = el(doc, 'div', 'kta-trim');
    const back = el(doc, 'div', 'kta');
    back.appendChild(el(doc, 'div', 'kta-back-hd', 'KETENTUAN KARTU TANDA ANGGOTA'));
    const ol = el(doc, 'ol', 'kta-rules');
    ol.appendChild(el(doc, 'li', undefined, 'Kartu ini merupakan identitas resmi anggota PSI DPC Kecamatan Cikupa.'));
    ol.appendChild(el(doc, 'li', undefined, 'Kartu ini tidak dapat dipindahtangankan kepada pihak lain.'));
    ol.appendChild(el(doc, 'li', undefined, 'Apabila menemukan kartu ini, mohon mengembalikannya ke Sekretariat DPC PSI Kecamatan Cikupa.'));
    back.appendChild(ol);

    const bFt = el(doc, 'div', 'kta-back-ft');
    if (logoPng) {
      const img = el(doc, 'img', 'kta-back-logo');
      img.src = logoPng;
      img.alt = 'Logo PSI';
      bFt.appendChild(img);
    } else {
      bFt.appendChild(el(doc, 'div'));
    }
    const bSig = el(doc, 'div', 'kta-back-sig');
    const dStr = new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
    bSig.appendChild(el(doc, 'p', undefined, `Cikupa, ${dStr}`));
    const orgP = el(doc, 'p', undefined, 'DPC PSI Kec. Cikupa');
    orgP.style.fontWeight = '700';
    bSig.appendChild(orgP);
    bSig.appendChild(el(doc, 'p', 'line', 'Ketua / Sekretaris'));
    bFt.appendChild(bSig);
    back.appendChild(bFt);
    bTrim.appendChild(back);
    bSlot.appendChild(bTrim);
    wrap.appendChild(bSlot);

    body.appendChild(wrap);
    return;
  }

  if (spec.kind === 'member-profile') {
    const m = spec.member;
    appendLetterhead(doc, body, logoPng, 'Profil Data Anggota', `ID: ${m.idAnggota}`);
    const rows: Array<[string, string]> = [
      ['ID Anggota', m.idAnggota],
      ['Nama Lengkap', m.namaLengkap],
      ['NIK', m.nik || '—'],
      ['Jenis Kelamin', m.jenisKelamin || '—'],
      ['Tempat, Tanggal Lahir', `${m.tempatLahir || '—'}, ${formatIndonesianDate(m.tanggalLahir)}`],
      ['Usia', m.umur ? `${m.umur} tahun` : '—'],
      ['Alamat Lengkap', m.alamatLengkap || '—'],
      ['RT / RW', m.rtRw || '—'],
      ['Desa / Kelurahan', m.desaKelurahan || '—'],
      ['No. Telepon / WA', m.noTelepon || '—'],
      ['Email', m.email || '—'],
      ['Jabatan Organisasi', m.jabatan || 'Anggota / Kader'],
      ['Tanggal Bergabung', formatIndonesianDate(m.tanggalBergabung)],
      ['Status Keanggotaan', m.statusKeanggotaan],
      ['Keterangan', m.keterangan || '—'],
    ];
    const table = el(doc, 'table', 'meta-table');
    const tbody = el(doc, 'tbody');
    for (const [k, v] of rows) {
      const tr = el(doc, 'tr');
      tr.appendChild(el(doc, 'th', undefined, k));
      tr.appendChild(el(doc, 'td', undefined, v));
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    body.appendChild(table);
    appendSignature(doc, body, 'Pengurus DPC / Sekretaris');
    return;
  }

  if (spec.kind === 'coord-minutes') {
    const m = spec.meeting;
    const min = spec.minutes;
    appendLetterhead(doc, body, logoPng, 'NOTULEN & HASIL KEPUTUSAN RAPAT', `${m.nomorAgenda} · ${m.judul}`);
    const table = el(doc, 'table', 'meta-grid');
    const tbody = el(doc, 'tbody');
    const metaPairs: Array<[string, string, string, string]> = [
      ['No. Agenda', m.nomorAgenda, 'Status Notulen', min.status],
      ['Judul Rapat', m.judul, 'Jenis Rapat', m.meetingTypeName],
      ['Tanggal / Waktu', `${formatIndonesianDate(m.tanggal)} · ${m.jamMulai}${m.jamSelesai ? `-${m.jamSelesai}` : ''} WIB`, 'Tingkat / Wilayah', `${m.tingkat}${m.villageName && m.villageName !== 'SEMUA' ? ` · ${m.villageName}` : ' · DPC Cikupa'}`],
      ['Lokasi', m.lokasi || '—', 'Penyelenggara', m.penyelenggaraNama || '—'],
      ['Pimpinan Rapat', m.pimpinanNama || '—', 'Notulis', min.notulisName || m.notulisNama || '—'],
      ['Undangan / Hadir', `${m.totalDiundang} undangan / ${m.totalHadir} hadir`, 'Batas Waktu', min.batasWaktu ? formatIndonesianDate(min.batasWaktu) : '—'],
    ];
    for (const [k1, v1, k2, v2] of metaPairs) {
      const tr = el(doc, 'tr');
      tr.appendChild(el(doc, 'th', undefined, k1));
      tr.appendChild(el(doc, 'td', undefined, v1));
      tr.appendChild(el(doc, 'th', undefined, k2));
      tr.appendChild(el(doc, 'td', undefined, v2));
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    body.appendChild(table);

    const sections: Array<[string, string]> = [
      ['I. Pembukaan', min.pembukaan || '—'],
      ['II. Pokok Pembahasan', min.pokokPembahasan || '—'],
      ['III. Penyampaian Laporan', min.penyampaianLaporan || '—'],
      ['IV. Masukan Peserta', min.masukanPeserta || '—'],
      ['V. Kesimpulan', min.kesimpulan || '—'],
      ['VI. Keputusan Rapat (Ringkas)', min.keputusanRingkas || '—'],
      ['VII. Penanggung Jawab Utama', min.penanggungJawab || '—'],
      ['VIII. Catatan Tambahan', min.catatanTambahan || '—'],
    ];
    for (const [h, text] of sections) {
      const sec = el(doc, 'div', 'sec');
      sec.appendChild(el(doc, 'h2', 'sec-h', h));
      sec.appendChild(el(doc, 'p', 'sec-p', text));
      body.appendChild(sec);
    }
    if (spec.decisions && spec.decisions.length > 0) {
      const sec = el(doc, 'div', 'sec');
      sec.appendChild(el(doc, 'h2', 'sec-h', 'IX. Daftar Keputusan & Target Penyelesaian'));
      const dTable = el(doc, 'table', 'meta-grid');
      const dHead = el(doc, 'thead');
      const hRow = el(doc, 'tr');
      for (const h of ['Nomor', 'Keputusan', 'Penanggung Jawab', 'Target', 'Prioritas']) {
        hRow.appendChild(el(doc, 'th', undefined, h));
      }
      dHead.appendChild(hRow);
      dTable.appendChild(dHead);
      const dBody = el(doc, 'tbody');
      for (const d of spec.decisions) {
        const tr = el(doc, 'tr');
        tr.appendChild(el(doc, 'td', undefined, d.nomorKeputusan));
        tr.appendChild(el(doc, 'td', undefined, d.isiKeputusan));
        tr.appendChild(el(doc, 'td', undefined, d.penanggungJawab || '—'));
        tr.appendChild(el(doc, 'td', undefined, d.targetPenyelesaian ? formatIndonesianDate(d.targetPenyelesaian) : '—'));
        tr.appendChild(el(doc, 'td', undefined, d.prioritas));
        dBody.appendChild(tr);
      }
      dTable.appendChild(dBody);
      sec.appendChild(dTable);
      body.appendChild(sec);
    }
    appendSignature(doc, body, min.disahkanOlehName || m.pimpinanNama || 'Pimpinan Rapat / Pengesah');
    return;
  }

  // rapat-notulen
  const r = spec.rapat;
  appendLetterhead(doc, body, logoPng, 'Berita Acara & Notulen Rapat', `${r.idRapat} · ${r.judulRapat}`);
  const table = el(doc, 'table', 'meta-grid');
  const tbody = el(doc, 'tbody');
  const metaPairs: Array<[string, string, string, string]> = [
    ['Judul Rapat', r.judulRapat, 'ID Rapat', r.idRapat],
    ['Jenis Rapat', r.jenisRapat, 'Status', r.statusRapat],
    ['Tanggal / Waktu', `${formatIndonesianDate(r.tanggal)}${r.waktu ? ` · ${r.waktu}` : ''}`, 'Tingkat / Wilayah', `${r.tingkat}${r.desaKelurahan && r.desaKelurahan !== 'SEMUA' ? ` · ${r.desaKelurahan}` : ''}`],
    ['Tempat', r.tempat || '—', 'Penanggung Jawab', r.penanggungJawab || '—'],
  ];
  for (const [k1, v1, k2, v2] of metaPairs) {
    const tr = el(doc, 'tr');
    tr.appendChild(el(doc, 'th', undefined, k1));
    tr.appendChild(el(doc, 'td', undefined, v1));
    tr.appendChild(el(doc, 'th', undefined, k2));
    tr.appendChild(el(doc, 'td', undefined, v2));
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  body.appendChild(table);

  const sections: Array<[string, string]> = [
    ['I. Agenda Rapat', r.agenda || '—'],
    ['II. Hasil / Keputusan Rapat', r.hasilRapat || '—'],
    ['III. Notulen / Catatan Rapat', r.notulen || '—'],
  ];
  for (const [h, text] of sections) {
    const sec = el(doc, 'div', 'sec');
    sec.appendChild(el(doc, 'h2', 'sec-h', h));
    sec.appendChild(el(doc, 'p', 'sec-p', text));
    body.appendChild(sec);
  }
  appendSignature(doc, body, r.penanggungJawab ? `${r.penanggungJawab} / Notulis` : 'Pimpinan Rapat / Sekretaris');
}

export async function printDocumentA4(
  spec: PrintDocumentSpec,
  customLogoUrl?: string | null,
  orientationOverride?: PageOrientation,
): Promise<'printed' | 'blocked'> {
  const orientation = orientationOverride ?? getDefaultOrientation(spec);
  const logoPng = await loadLogoPngDataUrl(customLogoUrl);

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '1px';
  iframe.style.height = '1px';
  iframe.style.opacity = '0';
  iframe.style.border = '0';
  iframe.style.pointerEvents = 'none';
  document.body.appendChild(iframe);

  const cleanup = () => {
    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
  };
  const safetyTimer = window.setTimeout(cleanup, 60_000);

  try {
    const win = iframe.contentWindow;
    const doc = iframe.contentDocument;
    if (!win || !doc) {
      window.clearTimeout(safetyTimer);
      cleanup();
      return 'blocked';
    }

    doc.title = spec.kind === 'table' || spec.kind === 'org-structure'
      ? spec.title
      : spec.filename.replace(/\.pdf$/i, '');

    const style = doc.createElement('style');
    style.textContent = buildPrintStyles(orientation);
    doc.head.textContent = '';
    doc.head.appendChild(style);

    populateDocument(doc, spec, logoPng);

    // Ensure embedded logo image finishes decoding before invoking print
    const imgs = Array.from(doc.querySelectorAll('img'));
    await Promise.all(
      imgs.map((img) =>
        img.complete
          ? Promise.resolve()
          : new Promise<void>((res) => {
              const t = window.setTimeout(res, 1500);
              img.onload = () => { window.clearTimeout(t); res(); };
              img.onerror = () => { window.clearTimeout(t); res(); };
            }),
      ),
    );
    await new Promise<void>((res) => window.requestAnimationFrame(() => res()));

    let beforePrintFired = false;
    const onBefore = () => { beforePrintFired = true; };
    const onAfter = () => {
      window.clearTimeout(safetyTimer);
      window.setTimeout(cleanup, 500);
    };
    win.addEventListener('beforeprint', onBefore, { once: true });
    win.addEventListener('afterprint', onAfter, { once: true });

    const start = performance.now();
    win.focus();
    win.print();
    const elapsed = performance.now() - start;

    await new Promise<void>((res) => window.setTimeout(res, 250));

    // In sandboxed iframes without allow-modals, print() returns immediately without firing beforeprint
    if (!beforePrintFired && elapsed < 120) {
      window.clearTimeout(safetyTimer);
      cleanup();
      return 'blocked';
    }
    return 'printed';
  } catch {
    window.clearTimeout(safetyTimer);
    cleanup();
    return 'blocked';
  }
}
