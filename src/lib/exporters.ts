import ExcelJS from 'exceljs';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatIndonesianDate, sanitizeSpreadsheetCell } from '../shared/schema';
import type { AnggotaRecord, PengurusRecord, RapatRecord } from '../shared/schema';
import type { MeetingDecisionDoc, MeetingDoc, MeetingMinutesDoc } from '../shared/coordinationSchema';

export type PageOrientation = 'portrait' | 'landscape';

export type PrintDocumentSpec =
  | {
      kind: 'table';
      filename: string;
      title: string;
      subtitle?: string;
      columns: string[];
      rows: Array<Array<string | number>>;
      orientation?: PageOrientation;
      summaryItems?: Array<{ label: string; value: string | number }>;
      showSignature?: boolean;
      signatureRole?: string;
      logSource?: string;
    }
  | {
      kind: 'org-structure';
      filename: string;
      title: string;
      subtitle?: string;
      groups: Array<{ heading?: string; members: PengurusRecord[] }>;
      showSignature?: boolean;
      signatureRole?: string;
      logSource?: string;
    }
  | {
      kind: 'member-card';
      filename: string;
      member: AnggotaRecord;
    }
  | {
      kind: 'member-profile';
      filename: string;
      member: AnggotaRecord;
    }
  | {
      kind: 'rapat-notulen';
      filename: string;
      rapat: RapatRecord;
    }
  | {
      kind: 'coord-minutes';
      filename: string;
      meeting: MeetingDoc;
      minutes: MeetingMinutesDoc;
      decisions?: MeetingDecisionDoc[];
      qrDataUrl?: string | null;
    };

const FALLBACK_PSI_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="24 20 144 134" fill="none">' +
  '<path fill="#FF000C" fill-rule="evenodd" d="M68 27C52 27 40 37 40 50C40 59 43 66 47 72C41 69 36 65 32 59C35 72 44 80 54 83L68 98C81 84 96 73 115 65L78 51C70 53 58 53 57 46C56 40 62 36 72 36C68 34 67 30 68 27ZM70 62L77 60L80 71Z"/>' +
  '<path fill="#000000" d="M50 145C59 115 76 89 103 75L134 88Q149 102 157 119H153Q146 106 138 97L158 145H137L130 128L84 116L72 145H50Z"/>' +
  '</svg>';

const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp);base64,/;
const logoCache = new Map<string, string | null>();

function rasterizeImageToPng(src: string, maxDim = 220): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 4000);
    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const w = img.naturalWidth || maxDim;
        const h = img.naturalHeight || maxDim;
        const scale = Math.min(maxDim / w, maxDim / h, 2);
        const cw = Math.max(1, Math.round(w * scale));
        const ch = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.clearRect(0, 0, cw, ch);
        ctx.drawImage(img, 0, 0, cw, ch);
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

export async function loadLogoPngDataUrl(customLogoUrl?: string | null): Promise<string | null> {
  const key = customLogoUrl && SAFE_DATA_IMAGE_RE.test(customLogoUrl) ? customLogoUrl : '__DEFAULT__';
  if (logoCache.has(key)) return logoCache.get(key) ?? null;

  let png: string | null = null;
  if (key !== '__DEFAULT__') {
    png = await rasterizeImageToPng(key, 240);
  }
  if (!png) {
    try {
      const res = await fetch('/psi-logo.svg');
      if (res.ok) {
        const svgText = await res.text();
        png = await rasterizeImageToPng(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`, 240);
      }
    } catch {
      // fall through to embedded SVG
    }
  }
  if (!png) {
    png = await rasterizeImageToPng(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(FALLBACK_PSI_SVG)}`, 240);
  }
  logoCache.set(key, png);
  return png;
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Delay revoke so browsers never abort the download while reading the blob URL
  window.setTimeout(() => URL.revokeObjectURL(url), 15_000);
}

function formatLongIndonesianDate(date = new Date()): string {
  return date.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
}

export function getDefaultOrientation(spec: PrintDocumentSpec): PageOrientation {
  if (spec.kind === 'table') {
    return spec.orientation ?? (spec.columns.length > 7 ? 'landscape' : 'portrait');
  }
  return 'portrait';
}

export async function exportToExcel(options: {
  filename: string;
  sheetName?: string;
  title?: string;
  subtitle?: string;
  columns: string[];
  rows: Array<Array<string | number>>;
}): Promise<void> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SIMO PSI DPC Kecamatan Cikupa';
  wb.created = new Date();
  const ws = wb.addWorksheet((options.sheetName || 'Data').slice(0, 31));

  if (options.title) {
    const tRow = ws.addRow([options.title]);
    tRow.font = { bold: true, size: 13 };
    if (options.subtitle) {
      const sRow = ws.addRow([options.subtitle]);
      sRow.font = { size: 10, color: { argb: 'FF4B5563' } };
    }
    ws.addRow([]);
  }

  const headerRow = ws.addRow(options.columns.map(sanitizeSpreadsheetCell));
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC81E2B' } };
  headerRow.alignment = { vertical: 'middle', horizontal: 'left' };
  headerRow.height = 22;

  for (const row of options.rows) {
    const added = ws.addRow(row.map((c) => sanitizeSpreadsheetCell(c)));
    added.font = { size: 10 };
  }

  ws.columns.forEach((col, idx) => {
    const headerLen = String(options.columns[idx] ?? '').length;
    const maxData = options.rows.slice(0, 100).reduce((m, r) => Math.max(m, String(r[idx] ?? '').length), 0);
    col.width = Math.min(44, Math.max(10, headerLen + 3, maxData + 2));
  });

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const safeName = options.filename.endsWith('.xlsx') ? options.filename : `${options.filename}.xlsx`;
  triggerDownload(blob, safeName);
}

export function exportToCsv(options: {
  filename: string;
  columns: string[];
  rows: Array<Array<string | number>>;
}): void {
  const escape = (val: unknown) => {
    const safe = sanitizeSpreadsheetCell(val);
    if (/[",\n\r]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`;
    return safe;
  };
  const lines = [
    options.columns.map(escape).join(','),
    ...options.rows.map((r) => r.map(escape).join(',')),
  ];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const safeName = options.filename.endsWith('.csv') ? options.filename : `${options.filename}.csv`;
  triggerDownload(blob, safeName);
}

function drawPdfLetterhead(
  doc: jsPDF,
  logoPng: string | null,
  title: string,
  subtitle?: string,
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 12;
  let textX = marginX;

  if (logoPng) {
    try {
      doc.addImage(logoPng, 'PNG', marginX, 9.5, 14, 13);
      textX = marginX + 17;
    } catch {
      textX = marginX;
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(200, 30, 43);
  doc.text('PARTAI SOLIDARITAS INDONESIA (PSI)', textX, 13.5);

  doc.setTextColor(17, 24, 39);
  doc.setFontSize(11);
  doc.text('DEWAN PENGURUS CABANG (DPC) KECAMATAN CIKUPA', textX, 18.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(75, 85, 99);
  doc.text('Kabupaten Tangerang, Provinsi Banten  ·  Partai Super Tbk.', textX, 22);

  doc.setDrawColor(200, 30, 43);
  doc.setLineWidth(0.7);
  doc.line(marginX, 24.8, pageWidth - marginX, 24.8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(17, 24, 39);
  const titleLines = doc.splitTextToSize(title, pageWidth - marginX * 2) as string[];
  doc.text(titleLines, marginX, 30.8);
  let nextY = 30.8 + (titleLines.length - 1) * 5;

  const stamp = `Dicetak: ${new Date().toLocaleString('id-ID')}`;
  const subText = subtitle ? `${subtitle}  |  ${stamp}` : stamp;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(75, 85, 99);
  doc.text(subText, marginX, nextY + 4.5);

  return nextY + 8.5;
}

function drawPdfSignature(doc: jsPDF, startY: number, roleLabel = 'Ketua / Sekretaris DPC'): void {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  let y = startY + 8;
  if (y + 34 > pageHeight - 12) {
    doc.addPage();
    y = 20;
  }
  const blockW = 58;
  const centerX = pageWidth - 12 - blockW / 2;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(17, 24, 39);
  doc.text(`Cikupa, ${formatLongIndonesianDate()}`, centerX, y, { align: 'center' });
  doc.setFont('helvetica', 'bold');
  doc.text('DPC PSI Kecamatan Cikupa', centerX, y + 4.5, { align: 'center' });

  doc.setDrawColor(17, 24, 39);
  doc.setLineWidth(0.3);
  doc.line(centerX - blockW / 2 + 4, y + 23, centerX + blockW / 2 - 4, y + 23);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.text(roleLabel, centerX, y + 27, { align: 'center' });
}

function drawPdfFooters(doc: jsPDF): void {
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    doc.setDrawColor(228, 231, 236);
    doc.setLineWidth(0.25);
    doc.line(12, pageHeight - 10, pageWidth - 12, pageHeight - 10);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(107, 114, 128);
    doc.text('SIMO PSI – DPC Kecamatan Cikupa, Kabupaten Tangerang', 12, pageHeight - 6.2);
    doc.text(`Halaman ${i} dari ${totalPages}`, pageWidth - 12, pageHeight - 6.2, { align: 'right' });
  }
}

function getLastTableY(doc: jsPDF, fallback: number): number {
  const typed = doc as jsPDF & { lastAutoTable?: { finalY?: number } };
  return typed.lastAutoTable?.finalY ?? fallback;
}

export async function buildPdfDocument(
  spec: PrintDocumentSpec,
  customLogoUrl?: string | null,
  orientationOverride?: PageOrientation,
): Promise<jsPDF> {
  const logoPng = await loadLogoPngDataUrl(customLogoUrl);
  const orientation = orientationOverride ?? getDefaultOrientation(spec);
  const doc = new jsPDF({ orientation, unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  if (spec.kind === 'table') {
    let cursorY = drawPdfLetterhead(doc, logoPng, spec.title, spec.subtitle);

    if (spec.summaryItems && spec.summaryItems.length > 0) {
      const cols = Math.min(4, spec.summaryItems.length);
      const gap = 3;
      const boxW = (pageWidth - 24 - gap * (cols - 1)) / cols;
      const boxH = 13.5;
      spec.summaryItems.forEach((item, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const x = 12 + col * (boxW + gap);
        const y = cursorY + row * (boxH + 2.5);
        doc.setFillColor(248, 249, 250);
        doc.setDrawColor(228, 231, 236);
        doc.setLineWidth(0.25);
        doc.roundedRect(x, y, boxW, boxH, 1.2, 1.2, 'FD');
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(75, 85, 99);
        doc.text(String(item.label), x + 2.8, y + 4.8);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10.5);
        doc.setTextColor(17, 24, 39);
        doc.text(String(item.value), x + 2.8, y + 10.6);
      });
      const rowCount = Math.ceil(spec.summaryItems.length / cols);
      cursorY += rowCount * (boxH + 2.5) + 2;
    }

    autoTable(doc, {
      startY: cursorY,
      head: [spec.columns],
      body: spec.rows.length > 0 ? spec.rows.map((r) => r.map((c) => String(c ?? ''))) : [[{ content: 'Tidak ada data untuk ditampilkan.', colSpan: Math.max(1, spec.columns.length), styles: { halign: 'center', textColor: [107, 114, 128] } }]],
      theme: 'grid',
      styles: {
        fontSize: orientation === 'landscape' ? 7.2 : 7.8,
        cellPadding: 1.9,
        textColor: [17, 24, 39],
        lineColor: [208, 213, 221],
        lineWidth: 0.2,
        overflow: 'linebreak',
      },
      headStyles: {
        fillColor: [200, 30, 43],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        lineColor: [165, 22, 34],
      },
      alternateRowStyles: { fillColor: [248, 249, 250] },
      margin: { left: 12, right: 12, top: 14, bottom: 16 },
    });

    if (spec.showSignature !== false) {
      drawPdfSignature(doc, getLastTableY(doc, cursorY + 20), spec.signatureRole);
    }
    drawPdfFooters(doc);
    return doc;
  }

  if (spec.kind === 'org-structure') {
    let cursorY = drawPdfLetterhead(doc, logoPng, spec.title, spec.subtitle);
    const cols = 3;
    const gap = 4;
    const cardW = (pageWidth - 24 - gap * (cols - 1)) / cols;
    const cardH = 22;

    for (const group of spec.groups) {
      if (group.members.length === 0) continue;
      if (group.heading) {
        if (cursorY + 30 > pageHeight - 16) {
          doc.addPage();
          cursorY = 16;
        }
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9.5);
        doc.setTextColor(200, 30, 43);
        doc.text(group.heading, 12, cursorY + 4);
        doc.setDrawColor(228, 231, 236);
        doc.setLineWidth(0.3);
        doc.line(12, cursorY + 5.8, pageWidth - 12, cursorY + 5.8);
        cursorY += 8.5;
      }

      for (let i = 0; i < group.members.length; i += cols) {
        if (cursorY + cardH > pageHeight - 16) {
          doc.addPage();
          cursorY = 16;
        }
        const slice = group.members.slice(i, i + cols);
        slice.forEach((p, cIdx) => {
          const x = 12 + cIdx * (cardW + gap);
          doc.setFillColor(255, 255, 255);
          doc.setDrawColor(208, 213, 221);
          doc.setLineWidth(0.3);
          doc.roundedRect(x, cursorY, cardW, cardH, 1.5, 1.5, 'FD');

          doc.setFillColor(200, 30, 43);
          doc.rect(x, cursorY, cardW, 1.6, 'F');

          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7.2);
          doc.setTextColor(200, 30, 43);
          doc.text(doc.splitTextToSize(p.jabatan || 'Pengurus', cardW - 5)[0] ?? '', x + 2.8, cursorY + 6.5);

          doc.setFont('helvetica', 'bold');
          doc.setFontSize(8.8);
          doc.setTextColor(17, 24, 39);
          doc.text(doc.splitTextToSize(p.namaLengkap || '—', cardW - 5)[0] ?? '', x + 2.8, cursorY + 12);

          doc.setFont('helvetica', 'normal');
          doc.setFontSize(6.8);
          doc.setTextColor(107, 114, 128);
          doc.text(p.idAnggota || '—', x + 2.8, cursorY + 16.5);
          const sub = [p.desaKelurahan, p.noTelepon].filter(Boolean).join(' · ') || '—';
          doc.text(doc.splitTextToSize(sub, cardW - 5)[0] ?? '', x + 2.8, cursorY + 19.8);
        });
        cursorY += cardH + 3.5;
      }
      cursorY += 3;
    }

    if (spec.showSignature !== false) {
      drawPdfSignature(doc, cursorY, spec.signatureRole);
    }
    drawPdfFooters(doc);
    return doc;
  }

  if (spec.kind === 'member-card') {
    const m = spec.member;
    const cardW = 85.6;
    const cardH = 54;
    const x = (pageWidth - cardW) / 2;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(17, 24, 39);
    doc.text('KARTU TANDA ANGGOTA (KTA)', pageWidth / 2, 20, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(107, 114, 128);
    doc.text('Ukuran Standar CR80 (85,6 × 54 mm) — Skala Cetak 100% pada Kertas A4', pageWidth / 2, 25, { align: 'center' });

    // Front side label
    const frontY = 38;
    doc.setFontSize(7.5);
    doc.text('TAMPAK DEPAN', pageWidth / 2, frontY - 3, { align: 'center' });

    // Dashed trim border
    doc.setDrawColor(156, 163, 175);
    doc.setLineWidth(0.25);
    doc.setLineDashPattern([1.5, 1.5], 0);
    doc.rect(x - 1.5, frontY - 1.5, cardW + 3, cardH + 3);
    doc.setLineDashPattern([], 0);

    // Front card body
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(208, 213, 221);
    doc.setLineWidth(0.35);
    doc.roundedRect(x, frontY, cardW, cardH, 2.5, 2.5, 'FD');

    // Red header band
    doc.setFillColor(200, 30, 43);
    doc.roundedRect(x, frontY, cardW, 13.5, 2.5, 2.5, 'F');
    doc.rect(x, frontY + 9, cardW, 4.5, 'F');

    // White logo badge
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(x + 3.5, frontY + 2.2, 9.5, 9, 1.2, 1.2, 'F');
    if (logoPng) {
      try {
        doc.addImage(logoPng, 'PNG', x + 4.3, frontY + 2.9, 7.9, 7.4);
      } catch {
        // ignore
      }
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(255, 255, 255);
    doc.text('PARTAI SOLIDARITAS INDONESIA', x + 15.2, frontY + 6.4);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.2);
    doc.text('KARTU TANDA ANGGOTA · DPC KEC. CIKUPA', x + 15.2, frontY + 10.1);

    // Name & ID
    doc.setFontSize(5.5);
    doc.setTextColor(107, 114, 128);
    doc.text('Nama Lengkap', x + 4, frontY + 17.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.2);
    doc.setTextColor(17, 24, 39);
    const nameLines = (doc.splitTextToSize(m.namaLengkap || '—', 58) as string[]).slice(0, 2);
    doc.text(nameLines, x + 4, frontY + 21.6);

    doc.setFont('courier', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(200, 30, 43);
    doc.text(m.idAnggota || '—', x + 4, frontY + 26.8);

    // Photo placeholder 3x4 (14 x 18.5 mm)
    doc.setFillColor(248, 249, 250);
    doc.setDrawColor(208, 213, 221);
    doc.setLineWidth(0.25);
    doc.rect(x + cardW - 18, frontY + 16, 14, 18, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.5);
    doc.setTextColor(156, 163, 175);
    doc.text('Foto', x + cardW - 11, frontY + 24, { align: 'center' });
    doc.text('3 × 4', x + cardW - 11, frontY + 27, { align: 'center' });

    // Divider
    doc.setDrawColor(228, 231, 236);
    doc.line(x + 4, frontY + 35.5, x + cardW - 4, frontY + 35.5);

    // 2x2 grid
    const fields: Array<[string, string, number, number]> = [
      ['NIK', m.nik || '—', x + 4, frontY + 39],
      ['Desa / Kelurahan', m.desaKelurahan || '—', x + 44, frontY + 39],
      ['Jabatan', m.jabatan || 'Anggota / Kader', x + 4, frontY + 45.2],
      ['Bergabung', formatIndonesianDate(m.tanggalBergabung), x + 44, frontY + 45.2],
    ];
    for (const [lbl, val, fx, fy] of fields) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(5.1);
      doc.setTextColor(107, 114, 128);
      doc.text(lbl, fx, fy);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.6);
      doc.setTextColor(17, 24, 39);
      doc.text(doc.splitTextToSize(val, 37)[0] ?? '—', fx, fy + 3);
    }

    // Card footer
    doc.setDrawColor(228, 231, 236);
    doc.line(x + 4, frontY + 49.6, x + cardW - 4, frontY + 49.6);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.3);
    doc.setTextColor(107, 114, 128);
    doc.text('Kabupaten Tangerang, Banten', x + 4, frontY + 52.3);
    doc.text(`Status: ${m.statusKeanggotaan}`, x + cardW - 4, frontY + 52.3, { align: 'right' });

    // Back side
    const backY = frontY + cardH + 20;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(107, 114, 128);
    doc.text('TAMPAK BELAKANG', pageWidth / 2, backY - 3, { align: 'center' });

    doc.setDrawColor(156, 163, 175);
    doc.setLineDashPattern([1.5, 1.5], 0);
    doc.rect(x - 1.5, backY - 1.5, cardW + 3, cardH + 3);
    doc.setLineDashPattern([], 0);

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(208, 213, 221);
    doc.setLineWidth(0.35);
    doc.roundedRect(x, backY, cardW, cardH, 2.5, 2.5, 'FD');

    doc.setFillColor(17, 24, 39);
    doc.roundedRect(x, backY, cardW, 7.5, 2.5, 2.5, 'F');
    doc.rect(x, backY + 4, cardW, 3.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.2);
    doc.setTextColor(255, 255, 255);
    doc.text('KETENTUAN KARTU TANDA ANGGOTA', pageWidth / 2, backY + 4.9, { align: 'center' });

    const rules = [
      '1. Kartu ini merupakan identitas resmi anggota PSI DPC Kecamatan Cikupa.',
      '2. Kartu ini tidak dapat dipindahtangankan kepada pihak lain.',
      '3. Apabila menemukan kartu ini, mohon mengembalikannya ke Sekretariat DPC PSI Kecamatan Cikupa.',
    ];
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.2);
    doc.setTextColor(55, 65, 81);
    let ry = backY + 13;
    for (const rule of rules) {
      const lines = doc.splitTextToSize(rule, cardW - 10) as string[];
      doc.text(lines, x + 5, ry);
      ry += lines.length * 3.1 + 1.5;
    }

    const sigX = x + cardW - 20;
    doc.setFontSize(5.8);
    doc.setTextColor(17, 24, 39);
    doc.text(`Cikupa, ${formatLongIndonesianDate()}`, sigX, backY + 36, { align: 'center' });
    doc.setFont('helvetica', 'bold');
    doc.text('DPC PSI Kec. Cikupa', sigX, backY + 39, { align: 'center' });
    doc.setDrawColor(17, 24, 39);
    doc.line(sigX - 13, backY + 47.5, sigX + 13, backY + 47.5);
    doc.setFont('helvetica', 'normal');
    doc.text('Ketua / Sekretaris', sigX, backY + 50.3, { align: 'center' });

    if (logoPng) {
      try {
        doc.addImage(logoPng, 'PNG', x + 6, backY + 37, 11, 10.2);
      } catch {
        // ignore
      }
    }

    drawPdfFooters(doc);
    return doc;
  }

  if (spec.kind === 'member-profile') {
    const m = spec.member;
    const cursorY = drawPdfLetterhead(doc, logoPng, 'Profil Data Anggota', `ID: ${m.idAnggota}`);

    const profileRows: Array<[string, string]> = [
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

    autoTable(doc, {
      startY: cursorY,
      body: profileRows,
      theme: 'grid',
      styles: { fontSize: 9, cellPadding: 2.8, textColor: [17, 24, 39], lineColor: [208, 213, 221], lineWidth: 0.25 },
      columnStyles: {
        0: { cellWidth: 52, fontStyle: 'bold', fillColor: [248, 249, 250], textColor: [55, 65, 81] },
        1: { cellWidth: 'auto' },
      },
      margin: { left: 12, right: 12, bottom: 16 },
    });

    drawPdfSignature(doc, getLastTableY(doc, cursorY + 120), 'Pengurus DPC / Sekretaris');
    drawPdfFooters(doc);
    return doc;
  }

  if (spec.kind === 'coord-minutes') {
    const m = spec.meeting;
    const min = spec.minutes;
    let cursorY = drawPdfLetterhead(
      doc,
      logoPng,
      'NOTULEN & HASIL KEPUTUSAN RAPAT',
      `${m.nomorAgenda} · ${m.judul}`,
    );

    const metaRows: Array<[string, string, string, string]> = [
      ['No. Agenda', m.nomorAgenda, 'Status Notulen', min.status],
      ['Judul Rapat', m.judul, 'Jenis Rapat', m.meetingTypeName],
      ['Tingkat / Wilayah', `${m.tingkat}${m.villageName && m.villageName !== 'SEMUA' ? ` · ${m.villageName}` : ' · DPC Cikupa'}`, 'Tanggal / Waktu', `${formatIndonesianDate(m.tanggal)} · ${m.jamMulai}${m.jamSelesai ? `-${m.jamSelesai}` : ''} WIB`],
      ['Lokasi', m.lokasi || '—', 'Penyelenggara', m.penyelenggaraNama || '—'],
      ['Pimpinan Rapat', m.pimpinanNama || '—', 'Moderator / Notulis', `${m.moderatorNama || '—'} / ${min.notulisName || m.notulisNama || '—'}`],
      ['Undangan / Hadir', `${m.totalDiundang} undangan / ${m.totalHadir} hadir`, 'Batas Waktu Tindak Lanjut', min.batasWaktu ? formatIndonesianDate(min.batasWaktu) : '—'],
    ];

    autoTable(doc, {
      startY: cursorY,
      body: metaRows,
      theme: 'grid',
      styles: { fontSize: 8.1, cellPadding: 2.1, textColor: [17, 24, 39], lineColor: [208, 213, 221], lineWidth: 0.25 },
      columnStyles: {
        0: { cellWidth: 32, fontStyle: 'bold', fillColor: [248, 249, 250], textColor: [55, 65, 81] },
        2: { cellWidth: 34, fontStyle: 'bold', fillColor: [248, 249, 250], textColor: [55, 65, 81] },
      },
      margin: { left: 12, right: 12 },
    });

    cursorY = getLastTableY(doc, cursorY + 42) + 6;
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

    for (const [heading, content] of sections) {
      if (cursorY + 18 > pageHeight - 16) {
        doc.addPage();
        cursorY = 16;
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.2);
      doc.setTextColor(200, 30, 43);
      doc.text(heading, 12, cursorY);
      cursorY += 1.8;
      doc.setDrawColor(228, 231, 236);
      doc.line(12, cursorY, pageWidth - 12, cursorY);
      cursorY += 4.3;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.7);
      doc.setTextColor(17, 24, 39);
      const lines = doc.splitTextToSize(content, pageWidth - 24) as string[];
      for (const line of lines) {
        if (cursorY > pageHeight - 16) {
          doc.addPage();
          cursorY = 16;
        }
        doc.text(line, 12, cursorY);
        cursorY += 4.3;
      }
      cursorY += 3.2;
    }

    if (spec.decisions && spec.decisions.length > 0) {
      if (cursorY + 26 > pageHeight - 16) {
        doc.addPage();
        cursorY = 16;
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.2);
      doc.setTextColor(200, 30, 43);
      doc.text('IX. Daftar Keputusan & Target Penyelesaian', 12, cursorY);
      cursorY += 2.5;
      autoTable(doc, {
        startY: cursorY,
        head: [['No. Keputusan', 'Keputusan', 'Penanggung Jawab', 'Target', 'Prioritas']],
        body: spec.decisions.map((d) => [
          d.nomorKeputusan,
          d.isiKeputusan,
          d.penanggungJawab || '—',
          d.targetPenyelesaian ? formatIndonesianDate(d.targetPenyelesaian) : '—',
          d.prioritas,
        ]),
        theme: 'grid',
        styles: { fontSize: 7.8, cellPadding: 2, textColor: [17, 24, 39], lineColor: [208, 213, 221] },
        headStyles: { fillColor: [200, 30, 43], textColor: [255, 255, 255], fontStyle: 'bold' },
        margin: { left: 12, right: 12 },
      });
      cursorY = getLastTableY(doc, cursorY + 20) + 4;
    }

    if (cursorY + 38 > pageHeight - 12) {
      doc.addPage();
      cursorY = 20;
    }
    const leftX = 42;
    const rightX = pageWidth - 42;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(17, 24, 39);
    doc.text('Notulis Rapat,', leftX, cursorY + 8, { align: 'center' });
    doc.text(`Cikupa, ${formatLongIndonesianDate()}`, rightX, cursorY + 3.5, { align: 'center' });
    doc.setFont('helvetica', 'bold');
    doc.text('Pimpinan Rapat / Pengesah,', rightX, cursorY + 8, { align: 'center' });

    doc.setDrawColor(17, 24, 39);
    doc.setLineWidth(0.3);
    doc.line(leftX - 24, cursorY + 26, leftX + 24, cursorY + 26);
    doc.line(rightX - 26, cursorY + 26, rightX + 26, cursorY + 26);
    doc.text(min.notulisName || m.notulisNama || 'Notulis', leftX, cursorY + 30, { align: 'center' });
    doc.text(min.disahkanOlehName || m.pimpinanNama || 'Pimpinan Rapat', rightX, cursorY + 30, { align: 'center' });
    if (min.status === 'Disahkan' && min.disahkanAtStr) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(21, 128, 61);
      doc.text(`Disahkan pada ${min.disahkanAtStr.slice(0, 10)}`, rightX, cursorY + 34, { align: 'center' });
    }

    if (spec.qrDataUrl) {
      try {
        doc.addImage(spec.qrDataUrl, 'PNG', pageWidth / 2 - 11, cursorY + 5, 22, 22);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.2);
        doc.setTextColor(107, 114, 128);
        doc.text('QR Absensi', pageWidth / 2, cursorY + 30, { align: 'center' });
      } catch {
        // ignore QR embed error
      }
    }

    drawPdfFooters(doc);
    return doc;
  }

  // rapat-notulen
  const r = spec.rapat;
  let cursorY = drawPdfLetterhead(doc, logoPng, 'Berita Acara & Notulen Rapat', `${r.idRapat} · ${r.judulRapat}`);

  const metaRows: Array<[string, string, string, string]> = [
    ['Judul Rapat', r.judulRapat, 'ID Rapat', r.idRapat],
    ['Jenis Rapat', r.jenisRapat, 'Status', r.statusRapat],
    ['Tanggal / Waktu', `${formatIndonesianDate(r.tanggal)}${r.waktu ? ` · ${r.waktu}` : ''}`, 'Tingkat / Wilayah', `${r.tingkat}${r.desaKelurahan && r.desaKelurahan !== 'SEMUA' ? ` · ${r.desaKelurahan}` : ''}`],
    ['Tempat', r.tempat || '—', 'Penanggung Jawab', r.penanggungJawab || '—'],
  ];

  autoTable(doc, {
    startY: cursorY,
    body: metaRows,
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.3, textColor: [17, 24, 39], lineColor: [208, 213, 221], lineWidth: 0.25 },
    columnStyles: {
      0: { cellWidth: 32, fontStyle: 'bold', fillColor: [248, 249, 250], textColor: [55, 65, 81] },
      2: { cellWidth: 34, fontStyle: 'bold', fillColor: [248, 249, 250], textColor: [55, 65, 81] },
    },
    margin: { left: 12, right: 12 },
  });

  cursorY = getLastTableY(doc, cursorY + 34) + 6;
  const sections: Array<[string, string]> = [
    ['I. Agenda Rapat', r.agenda || '—'],
    ['II. Hasil / Keputusan Rapat', r.hasilRapat || '—'],
    ['III. Notulen / Catatan Rapat', r.notulen || '—'],
  ];

  for (const [heading, content] of sections) {
    if (cursorY + 18 > pageHeight - 16) {
      doc.addPage();
      cursorY = 16;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(200, 30, 43);
    doc.text(heading, 12, cursorY);
    cursorY += 2;
    doc.setDrawColor(228, 231, 236);
    doc.line(12, cursorY, pageWidth - 12, cursorY);
    cursorY += 4.5;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(17, 24, 39);
    const lines = doc.splitTextToSize(content, pageWidth - 24) as string[];
    for (const line of lines) {
      if (cursorY > pageHeight - 16) {
        doc.addPage();
        cursorY = 16;
      }
      doc.text(line, 12, cursorY);
      cursorY += 4.6;
    }
    cursorY += 4;
  }

  drawPdfSignature(doc, cursorY, r.penanggungJawab ? `${r.penanggungJawab} / Notulis` : 'Pimpinan Rapat / Sekretaris');
  drawPdfFooters(doc);
  return doc;
}

export async function downloadPrintDocumentPdf(
  spec: PrintDocumentSpec,
  customLogoUrl?: string | null,
  orientationOverride?: PageOrientation,
): Promise<void> {
  const doc = await buildPdfDocument(spec, customLogoUrl, orientationOverride);
  const blob = doc.output('blob');
  const safeName = spec.filename.endsWith('.pdf') ? spec.filename : `${spec.filename}.pdf`;
  triggerDownload(blob, safeName);
}

export async function exportToPdf(options: {
  filename: string;
  title: string;
  subtitle?: string;
  columns: string[];
  rows: Array<Array<string | number>>;
  orientation?: PageOrientation;
  customLogoUrl?: string | null;
  summaryItems?: Array<{ label: string; value: string | number }>;
  showSignature?: boolean;
  signatureRole?: string;
}): Promise<void> {
  await downloadPrintDocumentPdf(
    {
      kind: 'table',
      filename: options.filename,
      title: options.title,
      subtitle: options.subtitle,
      columns: options.columns,
      rows: options.rows,
      orientation: options.orientation,
      summaryItems: options.summaryItems,
      showSignature: options.showSignature,
      signatureRole: options.signatureRole,
    },
    options.customLogoUrl,
  );
}

export function exportToJson(filename: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' });
  const safeName = filename.endsWith('.json') ? filename : `${filename}.json`;
  triggerDownload(blob, safeName);
}

export interface ParsedWorkbookSheet {
  name: string;
  headers: string[];
  headerRowIndex: number;
  rows: string[][];
}

function cellToString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if ('result' in obj && obj.result !== undefined) return cellToString(obj.result);
    if ('text' in obj && typeof obj.text === 'string') return obj.text.trim();
    if ('richText' in obj && Array.isArray(obj.richText)) {
      return obj.richText.map((t) => String((t as { text?: string }).text ?? '')).join('').trim();
    }
    return '';
  }
  return String(value).trim();
}

function parseCsvText(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let inQuotes = false;
  const cleaned = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"' && cleaned[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',' || ch === ';') {
      row.push(cur.trim());
      cur = '';
    } else if (ch === '\n') {
      row.push(cur.trim());
      rows.push(row);
      row = [];
      cur = '';
    } else if (ch !== '\r') {
      cur += ch;
    }
  }
  if (cur.length > 0 || row.length > 0) {
    row.push(cur.trim());
    rows.push(row);
  }
  return rows;
}

function pickHeaderRow(matrix: string[][]): number {
  let best = 0;
  let bestScore = -1;
  for (let i = 0; i < Math.min(15, matrix.length); i++) {
    const row = matrix[i] ?? [];
    let score = 0;
    for (const c of row) {
      const k = c.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!k) continue;
      if (
        [
          'NAMA', 'NAMALENGKAP', 'NIK', 'IDANGGOTA', 'DESAKELURAHAN', 'JENISKELAMIN', 'JABATAN', 'STATUS', 'NOTELEPONWA', 'ALAMAT',
          'KODE', 'KODEWILAYAH', 'KODEDESA', 'KODEINDUK', 'TINGKAT', 'LEVEL', 'DAPIL', 'KODEDAPIL', 'NOTPS', 'NOMORTPS', 'KODETPS',
          'DPT', 'DPTB', 'DPK', 'KURSI', 'JUMLAHKURSI', 'PARTAI', 'KODEPARTAI', 'CALEG', 'NOURUT', 'NOMORURUT', 'KECAMATAN', 'JENISPEMILIHAN',
        ].some((h) => k === h || k.includes(h))
      ) {
        score += 3;
      } else if (k.length <= 24) {
        score += 0.25;
      }
    }
    if (score > bestScore && score >= 3) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

export async function parseSpreadsheetFile(file: File): Promise<ParsedWorkbookSheet[]> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.csv')) {
    const text = await file.text();
    const matrix = parseCsvText(text).filter((r) => r.some((c) => c !== ''));
    if (matrix.length === 0) return [];
    const hIdx = pickHeaderRow(matrix);
    return [{
      name: file.name.replace(/\.csv$/i, ''),
      headerRowIndex: hIdx,
      headers: matrix[hIdx] ?? [],
      rows: matrix.slice(hIdx + 1).filter((r) => r.some((c) => c !== '')),
    }];
  }

  const buffer = await file.arrayBuffer();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const sheets: ParsedWorkbookSheet[] = [];

  wb.eachSheet((ws) => {
    const matrix: string[][] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const vals: string[] = [];
      const count = Math.max(row.cellCount, row.actualCellCount, ws.columnCount);
      for (let c = 1; c <= Math.min(count, 40); c++) {
        vals.push(cellToString(row.getCell(c).value));
      }
      if (vals.some((v) => v !== '')) matrix.push(vals);
    });
    if (matrix.length === 0) return;
    const hIdx = pickHeaderRow(matrix);
    const headers = (matrix[hIdx] ?? []).map((h, i) => h || `Kolom ${i + 1}`);
    const dataRows = matrix.slice(hIdx + 1).filter((r) =>
      r.some((c, i) => (headers[i] ?? '').toUpperCase() !== 'NO' && c !== ''),
    );
    sheets.push({
      name: ws.name,
      headerRowIndex: hIdx,
      headers,
      rows: dataRows,
    });
  });

  return sheets;
}
