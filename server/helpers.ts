import type { NextFunction, Request, Response } from 'express';
import {
  CORE_SHEETS,
  OFFICIAL_VILLAGES,
  SUPPORTING_SHEETS,
  VILLAGE_SHEET_HEADERS,
  buildJabatanOrderMap,
  calculateAge,
  canAccessVillage,
  compareJabatan,
  extractSpreadsheetId,
  formatTimestamp,
  getAppsScriptReadOnlyPermissions,
  getJabatanHierarchyRank,
  getPermissions,
  isAppsScriptSpreadsheetId,
  maskNik,
  normalizeGender,
  normalizeMemberId,
  normalizeMemberStatus,
  normalizeRole,
  normalizeText,
  normalizeVillageName,
  toIsoDate,
} from '../src/shared/schema.ts';
import type {
  AnggotaRecord,
  BackupLogRecord,
  JabatanRecord,
  KehadiranRecord,
  LogRecord,
  PengurusRecord,
  RapatRecord,
  RiwayatJabatanRecord,
  RiwayatPerubahanRecord,
  SafeUser,
  SettingRecord,
  UserPermissions,
  WilayahRecord,
} from '../src/shared/schema.ts';
import {
  SheetsApiError,
  appendSupportingRow,
  batchWriteRaw,
  columnIndexToLetter,
  deleteSheetRow,
  findColumnIndex,
  findSheetExact,
  getColumnFormulas,
  getField,
  parseSheetFromSnapshot,
  quoteSheetName,
  updateMappedRowPreservingFormulas,
  writeAlignedRowsSafely,
  writeRangeRaw,
} from './sheets.ts';
import type { CachedSnapshot, ParsedSheetTable, SheetFieldName } from './sheets.ts';
import { generateUniqueId, getSession, isValidAppsScriptUrl } from './security.ts';

export interface AuthedRequest extends Request {
  googleToken?: string;
  spreadsheetId?: string;
  sessionToken?: string;
  currentUser?: SafeUser;
  permissions?: UserPermissions;
}

export function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket.remoteAddress ?? 'unknown';
}

export function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 10 ? token : null;
}

export function requireGoogleToken(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!token) {
    res.status(401).json({ error: 'Token Google diperlukan. Silakan masuk dengan Google.', code: 'GOOGLE_UNAUTHORIZED' });
    return;
  }
  req.googleToken = token;
  next();
}

export type GoogleTokenEmailResult =
  | { status: 'ok'; email: string }
  | { status: 'unauthorized' }
  | { status: 'unverified' }
  | { status: 'unavailable' };

async function queryGoogleUserInfo(endpoint: string, accessToken: string): Promise<GoogleTokenEmailResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(endpoint, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: controller.signal,
    });
    if (res.status === 401) return { status: 'unauthorized' };
    if (!res.ok) return { status: 'unavailable' };
    const data = (await res.json()) as { email?: unknown; email_verified?: unknown };
    if (typeof data.email !== 'string') return { status: 'unverified' };
    const email = data.email.replace(/[\u200B-\u200D\uFEFF]/g, '').trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { status: 'unverified' };
    if (data.email_verified === false) return { status: 'unverified' };
    return { status: 'ok', email };
  } catch {
    return { status: 'unavailable' };
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchGoogleTokenEmailResult(accessToken: string): Promise<GoogleTokenEmailResult> {
  if (!accessToken) return { status: 'unauthorized' };
  const primary = await queryGoogleUserInfo('https://www.googleapis.com/oauth2/v3/userinfo', accessToken);
  if (primary.status === 'ok' || primary.status === 'unauthorized') return primary;
  const fallback = await queryGoogleUserInfo('https://openidconnect.googleapis.com/v1/userinfo', accessToken);
  if (fallback.status === 'ok' || fallback.status === 'unauthorized') return fallback;
  return primary.status === 'unverified' || fallback.status === 'unverified'
    ? { status: 'unverified' }
    : { status: 'unavailable' };
}

export async function fetchGoogleTokenEmail(accessToken: string): Promise<string | null> {
  const result = await fetchGoogleTokenEmailResult(accessToken);
  return result.status === 'ok' ? result.email : null;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const rawSid = String(req.headers['x-spreadsheet-id'] ?? '');
  const sid = extractSpreadsheetId(rawSid);

  if (sid && isAppsScriptSpreadsheetId(sid)) {
    const hasScript = isValidAppsScriptUrl(process.env.APPS_SCRIPT_URL?.trim() ?? '');
    const hasEnvAdmin = Boolean(process.env.SUPER_ADMIN_USERNAME?.trim() && process.env.SUPER_ADMIN_PASSWORD?.trim());
    if (!hasScript || !hasEnvAdmin) {
      res.status(503).json({
        error: 'Koneksi Google Apps Script belum aktif pada konfigurasi server.',
        code: 'APPS_SCRIPT_NOT_CONFIGURED',
      });
      return;
    }
    const sessionToken = String(req.headers['x-session-token'] ?? '').trim();
    const session = getSession(sessionToken, sid);
    if (!session) {
      res.status(401).json({ error: 'Sesi login aplikasi berakhir. Silakan masuk kembali.', code: 'SESSION_UNAUTHORIZED' });
      return;
    }
    if (
      req.method !== 'GET' &&
      req.method !== 'HEAD' &&
      req.path !== '/auth/logout' &&
      req.path !== '/sync'
    ) {
      res.status(403).json({
        error: 'Koneksi Google Apps Script bersifat baca saja (read-only). Untuk menambah atau mengubah data, keluar lalu masuk dengan Google Sheets.',
        code: 'READ_ONLY_APPS_SCRIPT',
      });
      return;
    }
    req.googleToken = '';
    req.spreadsheetId = sid;
    req.sessionToken = sessionToken;
    req.currentUser = session.user;
    req.permissions = getAppsScriptReadOnlyPermissions(session.user);
    next();
    return;
  }

  const token = extractBearer(req);
  if (!token) {
    res.status(401).json({ error: 'Sesi Google berakhir. Silakan masuk ulang.', code: 'GOOGLE_UNAUTHORIZED' });
    return;
  }
  if (!sid) {
    res.status(400).json({ error: 'ID Google Spreadsheet tidak valid atau belum terhubung.', code: 'SPREADSHEET_REQUIRED' });
    return;
  }
  const sessionToken = String(req.headers['x-session-token'] ?? '').trim();
  const session = getSession(sessionToken, sid);
  if (!session) {
    res.status(401).json({ error: 'Sesi login aplikasi berakhir. Silakan masuk kembali.', code: 'SESSION_UNAUTHORIZED' });
    return;
  }
  req.googleToken = token;
  req.spreadsheetId = sid;
  req.sessionToken = sessionToken;
  req.currentUser = session.user;
  req.permissions = getPermissions(session.user);
  next();
}

export function handleError(res: Response, err: unknown): void {
  if (err instanceof SheetsApiError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  if (err && typeof err === 'object' && 'issues' in err && Array.isArray((err as { issues: unknown[] }).issues)) {
    const issues = (err as { issues: Array<{ path?: Array<string | number>; message?: string }> }).issues;
    const msg = issues.map((i) => `${i.path?.length ? `${i.path.join('.')}: ` : ''}${i.message ?? 'tidak valid'}`).join('; ');
    res.status(400).json({ error: `Validasi gagal: ${msg}`, code: 'VALIDATION_ERROR' });
    return;
  }
  console.error('API Error:', err);
  res.status(500).json({ error: 'Terjadi kesalahan pada server. Silakan coba lagi.', code: 'INTERNAL_ERROR' });
}

export function parseUsers(snapshot: CachedSnapshot): Array<{
  user: SafeUser;
  passwordHash: string;
  rowNumber: number;
  version: string;
}> {
  const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.USERS);
  return table.rows
    .map((r) => {
      const rawUsername = getField(r.record, 'username').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
      const username = rawUsername.replace(/^@+/, '').trim() || rawUsername;
      if (!username) return null;
      const role = normalizeRole(getField(r.record, 'role'));
      const rawStatus = getField(r.record, 'statusAkun').replace(/[\u200B-\u200D\uFEFF]/g, '').trim().toLowerCase();
      const statusAkun =
        !rawStatus || rawStatus === 'aktif' || rawStatus === 'active'
          ? 'Aktif'
          : rawStatus === 'nonaktif' || rawStatus === 'tidak aktif' || rawStatus === 'inactive' || rawStatus === 'non-aktif'
            ? 'Nonaktif'
            : getField(r.record, 'statusAkun').trim();
      return {
        rowNumber: r.rowNumber,
        version: r.version,
        passwordHash: getField(r.record, 'passwordHash').replace(/[\u200B-\u200D\uFEFF]/g, '').trim(),
        user: {
          idUser: getField(r.record, 'idUser') || `USR-${r.rowNumber}`,
          namaLengkap: getField(r.record, 'namaLengkap') || username,
          username,
          role,
          tingkatAkses: getField(r.record, 'tingkatAkses') || (role === 'ADMIN DPRt' ? 'DPRt' : 'DPC'),
          wilayahAkses: normalizeText(getField(r.record, 'wilayahAkses')) || 'SEMUA',
          statusAkun,
          terakhirLogin: getField(r.record, 'terakhirLogin'),
          dibuatPada: getField(r.record, 'dibuatPada'),
          email: getField(r.record, 'email').replace(/[\u200B-\u200D\uFEFF]/g, '').trim().toLowerCase(),
          version: r.version,
        } satisfies SafeUser,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}

export function parseAnggotaList(snapshot: CachedSnapshot): AnggotaRecord[] {
  const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.ANGGOTA);
  return table.rows
    .map((r) => {
      const nama = getField(r.record, 'namaLengkap');
      const id = getField(r.record, 'idAnggota');
      if (!nama && !id) return null;
      const tglLahir = toIsoDate(getField(r.record, 'tanggalLahir'));
      const umur = calculateAge(tglLahir) || getField(r.record, 'umur');
      return {
        idAnggota: id || `ROW-${r.rowNumber}`,
        idAnggotaMissing: !id,
        namaLengkap: nama,
        nik: getField(r.record, 'nik').replace(/\s+/g, ''),
        jenisKelamin: normalizeGender(getField(r.record, 'jenisKelamin')),
        tempatLahir: getField(r.record, 'tempatLahir'),
        tanggalLahir: tglLahir,
        umur,
        alamatLengkap: getField(r.record, 'alamatLengkap'),
        rtRw: getField(r.record, 'rtRw'),
        desaKelurahan: normalizeVillageName(getField(r.record, 'desaKelurahan')),
        noTelepon: getField(r.record, 'noTelepon'),
        email: getField(r.record, 'email'),
        jabatan: getField(r.record, 'jabatan'),
        tanggalBergabung: toIsoDate(getField(r.record, 'tanggalBergabung')),
        statusKeanggotaan: normalizeMemberStatus(getField(r.record, 'statusKeanggotaan')),
        keterangan: getField(r.record, 'keterangan'),
        version: r.version,
        rowNumber: r.rowNumber,
      } satisfies AnggotaRecord;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}

export function maskAnggotaForUser(item: AnggotaRecord, perms: UserPermissions): AnggotaRecord {
  if (perms.canViewFullNik) {
    return { ...item, nikMasked: false };
  }
  return { ...item, nik: item.nik ? maskNik(item.nik) : '', nikMasked: Boolean(item.nik) };
}

export function parsePengurusList(snapshot: CachedSnapshot, tingkat: 'DPC' | 'DPRt'): PengurusRecord[] {
  const sheetName = tingkat === 'DPC' ? CORE_SHEETS.PENGURUS_DPC : CORE_SHEETS.PENGURUS_DPRT;
  const table = parseSheetFromSnapshot(snapshot, sheetName);
  return table.rows
    .map((r) => {
      const nama = getField(r.record, 'namaLengkap');
      const id = getField(r.record, 'idAnggota');
      if (!nama && !id) return null;
      const tglLahir = toIsoDate(getField(r.record, 'tanggalLahir'));
      return {
        idAnggota: id || `PGR-${tingkat}-${r.rowNumber}`,
        idAnggotaMissing: !id,
        namaLengkap: nama,
        nik: getField(r.record, 'nik').replace(/\s+/g, ''),
        jenisKelamin: normalizeGender(getField(r.record, 'jenisKelamin')),
        tempatLahir: getField(r.record, 'tempatLahir'),
        tanggalLahir: tglLahir,
        umur: calculateAge(tglLahir) || getField(r.record, 'umur'),
        jabatan: getField(r.record, 'jabatan'),
        desaKelurahan: normalizeVillageName(getField(r.record, 'desaKelurahan')),
        noTelepon: getField(r.record, 'noTelepon'),
        email: getField(r.record, 'email'),
        statusPengurus: getField(r.record, 'statusPengurus') || 'Aktif',
        keterangan: getField(r.record, 'keterangan'),
        tingkat,
        version: r.version,
        rowNumber: r.rowNumber,
      } satisfies PengurusRecord;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}

export function maskPengurusForUser(item: PengurusRecord, perms: UserPermissions): PengurusRecord {
  if (perms.canViewFullNik) return { ...item, nikMasked: false };
  return { ...item, nik: item.nik ? maskNik(item.nik) : '', nikMasked: Boolean(item.nik) };
}

export function sortPengurusByJabatan(
  items: readonly PengurusRecord[],
  jabatanList: readonly JabatanRecord[],
  tingkat: 'DPC' | 'DPRt',
  groupByDesa = tingkat === 'DPRt',
): PengurusRecord[] {
  const orderMap = buildJabatanOrderMap(jabatanList, tingkat);
  return [...items].sort((a, b) => {
    if (groupByDesa) {
      const desaDiff = (a.desaKelurahan || '').localeCompare(b.desaKelurahan || '', 'id');
      if (desaDiff !== 0) return desaDiff;
    }
    const jabDiff = compareJabatan(a.jabatan, b.jabatan, orderMap);
    if (jabDiff !== 0) return jabDiff;
    if (!groupByDesa) {
      const desaDiff = (a.desaKelurahan || '').localeCompare(b.desaKelurahan || '', 'id');
      if (desaDiff !== 0) return desaDiff;
    }
    return (a.namaLengkap || '').localeCompare(b.namaLengkap || '', 'id');
  });
}

export function parseJabatanList(snapshot: CachedSnapshot): JabatanRecord[] {
  const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.JABATAN);
  return table.rows
    .map((r) => {
      const nama = getField(r.record, 'namaJabatan') || getField(r.record, 'jabatan');
      const id = getField(r.record, 'idJabatan');
      if (!nama && !id) return null;
      const tRaw = getField(r.record, 'tingkat').toUpperCase();
      const tingkat: 'DPC' | 'DPRt' = tRaw.includes('DPRT') || tRaw.includes('DESA') ? 'DPRt' : 'DPC';
      const parsedUrutan = parseInt(getField(r.record, 'urutan'), 10);
      return {
        idJabatan: id || `JAB-${r.rowNumber}`,
        tingkat,
        namaJabatan: nama,
        urutan: Number.isFinite(parsedUrutan) && parsedUrutan > 0 ? parsedUrutan : r.rowNumber,
        status: getField(r.record, 'status') || 'Aktif',
        version: r.version,
        rowNumber: r.rowNumber,
      } satisfies JabatanRecord;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => {
      const tingkatDiff = (a.tingkat === 'DPC' ? 0 : 1) - (b.tingkat === 'DPC' ? 0 : 1);
      if (tingkatDiff !== 0) return tingkatDiff;
      const rankDiff = getJabatanHierarchyRank(a.namaJabatan) - getJabatanHierarchyRank(b.namaJabatan);
      if (rankDiff !== 0) return rankDiff;
      return a.urutan - b.urutan || a.namaJabatan.localeCompare(b.namaJabatan, 'id', { numeric: true });
    });
}

export function parseWilayahList(snapshot: CachedSnapshot): WilayahRecord[] {
  const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.DESA_KELURAHAN);
  if (table.rows.length === 0) {
    // Fallback strictly to the 14 official Cikupa villages (real geographic master, not member data)
    return OFFICIAL_VILLAGES.map((v) => ({
      kodeDesa: v.kode,
      desaKelurahan: v.nama,
      kecamatan: 'CIKUPA',
      kabupaten: 'KABUPATEN TANGERANG',
      status: 'Aktif',
      keterangan: '',
    }));
  }
  return table.rows
    .map((r) => {
      const nama = normalizeVillageName(getField(r.record, 'desaKelurahan'));
      if (!nama) return null;
      const official = OFFICIAL_VILLAGES.find((v) => v.nama === nama);
      return {
        kodeDesa: getField(r.record, 'kodeDesa') || official?.kode || nama.slice(0, 3),
        desaKelurahan: nama,
        kecamatan: getField(r.record, 'kecamatan') || 'CIKUPA',
        kabupaten: getField(r.record, 'kabupaten') || 'KABUPATEN TANGERANG',
        status: getField(r.record, 'status') || 'Aktif',
        keterangan: getField(r.record, 'keterangan'),
        version: r.version,
        rowNumber: r.rowNumber,
      } satisfies WilayahRecord;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}

export function parseRapatList(snapshot: CachedSnapshot): RapatRecord[] {
  const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.RAPAT);
  return table.rows
    .map((r) => {
      const judul = getField(r.record, 'judulRapat');
      const id = getField(r.record, 'idRapat');
      if (!judul && !id) return null;
      return {
        idRapat: id || `RPT-${r.rowNumber}`,
        judulRapat: judul,
        jenisRapat: getField(r.record, 'jenisRapat') || 'Rapat Harian',
        tanggal: toIsoDate(getField(r.record, 'tanggal')),
        waktu: getField(r.record, 'waktu'),
        tempat: getField(r.record, 'tempat'),
        tingkat: getField(r.record, 'tingkat') || 'DPC',
        desaKelurahan: normalizeVillageName(getField(r.record, 'desaKelurahan')) || 'SEMUA',
        agenda: getField(r.record, 'agenda'),
        penanggungJawab: getField(r.record, 'penanggungJawab'),
        hasilRapat: getField(r.record, 'hasilRapat'),
        notulen: getField(r.record, 'notulen'),
        statusRapat: getField(r.record, 'statusRapat') || 'Terjadwal',
        dibuatPada: getField(r.record, 'dibuatPada'),
        version: r.version,
        rowNumber: r.rowNumber,
      } satisfies RapatRecord;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => (b.tanggal || '').localeCompare(a.tanggal || ''));
}

export function parseKehadiranList(snapshot: CachedSnapshot): KehadiranRecord[] {
  const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.DAFTAR_HADIR);
  return table.rows
    .map((r) => {
      const id = getField(r.record, 'idKehadiran');
      const idRapat = getField(r.record, 'idRapat');
      const nama = getField(r.record, 'namaLengkap');
      if (!id && !idRapat && !nama) return null;
      return {
        idKehadiran: id || `ABS-${r.rowNumber}`,
        idRapat,
        judulRapat: getField(r.record, 'judulRapat'),
        tanggal: toIsoDate(getField(r.record, 'tanggal')),
        idAnggota: getField(r.record, 'idAnggota'),
        namaLengkap: nama,
        desaKelurahan: normalizeVillageName(getField(r.record, 'desaKelurahan')),
        jabatan: getField(r.record, 'jabatan'),
        statusKehadiran: getField(r.record, 'statusKehadiran') || 'Hadir',
        jamKehadiran: getField(r.record, 'jamKehadiran'),
        catatan: getField(r.record, 'catatan'),
        dicatatOleh: getField(r.record, 'dicatatOleh'),
        version: r.version,
        rowNumber: r.rowNumber,
      } satisfies KehadiranRecord;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}

export function parseLogs(snapshot: CachedSnapshot): LogRecord[] {
  const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.LOG_AKTIVITAS);
  return table.rows
    .map((r) => ({
      timestamp: getField(r.record, 'timestamp'),
      user: getField(r.record, 'username'),
      aksi: getField(r.record, 'aksi'),
      sumber: getField(r.record, 'sumber'),
      keterangan: getField(r.record, 'keterangan'),
    }))
    .filter((x) => x.timestamp || x.aksi || x.keterangan)
    .reverse();
}

export function parseRiwayatJabatan(snapshot: CachedSnapshot): RiwayatJabatanRecord[] {
  const table = parseSheetFromSnapshot(snapshot, SUPPORTING_SHEETS.RIWAYAT_JABATAN);
  return table.rows
    .map((r) => ({
      idRiwayat: getField(r.record, 'idRiwayat'),
      idAnggota: getField(r.record, 'idAnggota'),
      namaLengkap: getField(r.record, 'namaLengkap'),
      tingkat: getField(r.record, 'tingkat'),
      desaKelurahan: getField(r.record, 'desaKelurahan'),
      jabatanLama: getField(r.record, 'jabatanLama'),
      jabatanBaru: getField(r.record, 'jabatanBaru'),
      tanggalEfektif: getField(r.record, 'tanggalEfektif'),
      status: getField(r.record, 'status'),
      keterangan: getField(r.record, 'keterangan'),
      dicatatOleh: getField(r.record, 'dicatatOleh'),
      timestamp: getField(r.record, 'timestamp'),
    }))
    .filter((x) => x.idAnggota || x.jabatanBaru)
    .reverse();
}

export function parseRiwayatPerubahan(snapshot: CachedSnapshot): RiwayatPerubahanRecord[] {
  const table = parseSheetFromSnapshot(snapshot, SUPPORTING_SHEETS.RIWAYAT_PERUBAHAN);
  return table.rows
    .map((r) => ({
      idRiwayat: getField(r.record, 'idRiwayat'),
      sumber: getField(r.record, 'sumber'),
      idData: getField(r.record, 'idData'),
      aksi: getField(r.record, 'aksi'),
      dataSebelum: getField(r.record, 'dataSebelum'),
      dataSesudah: getField(r.record, 'dataSesudah'),
      diubahOleh: getField(r.record, 'diubahOleh'),
      timestamp: getField(r.record, 'timestamp'),
    }))
    .filter((x) => x.idData || x.aksi)
    .reverse();
}

export function parseBackupLogs(snapshot: CachedSnapshot): BackupLogRecord[] {
  const table = parseSheetFromSnapshot(snapshot, SUPPORTING_SHEETS.BACKUP_LOG);
  return table.rows
    .map((r) => ({
      idBackup: getField(r.record, 'idBackup'),
      timestamp: getField(r.record, 'timestamp'),
      dibuatOleh: r.record['DIBUATOLEH'] || '',
      jumlahSheet: getField(r.record, 'jumlahSheet'),
      totalRecord: getField(r.record, 'totalRecord'),
      tipe: getField(r.record, 'tipe'),
      catatan: getField(r.record, 'catatan'),
      status: getField(r.record, 'status'),
    }))
    .filter((x) => x.idBackup || x.timestamp)
    .reverse();
}

export function parseSettings(snapshot: CachedSnapshot): SettingRecord[] {
  const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.PENGATURAN);
  return table.rows
    .map((r) => ({
      kunci: getField(r.record, 'kunci'),
      nilai: getField(r.record, 'nilai'),
      keterangan: getField(r.record, 'keterangan'),
      diperbaruiPada: getField(r.record, 'diperbaruiPada'),
      diperbaruiOleh: getField(r.record, 'diperbaruiOleh'),
    }))
    .filter((x) => x.kunci);
}

export function getSettingValue(snapshot: CachedSnapshot, key: string, fallback: string): string {
  const settings = parseSettings(snapshot);
  const found = settings.find((s) => s.kunci.toLowerCase() === key.toLowerCase());
  return found && found.nilai !== '' ? found.nilai : fallback;
}

export async function recordChangeHistory(
  spreadsheetId: string,
  accessToken: string,
  snapshot: CachedSnapshot,
  sumber: string,
  idData: string,
  aksi: string,
  before: unknown,
  after: unknown,
  actor: string,
): Promise<void> {
  await appendSupportingRow(spreadsheetId, accessToken, snapshot, SUPPORTING_SHEETS.RIWAYAT_PERUBAHAN, [
    generateUniqueId('CHG'),
    sumber,
    idData,
    aksi,
    before ? JSON.stringify(before) : '',
    after ? JSON.stringify(after) : '',
    actor,
    formatTimestamp(),
  ]);
}

export async function recordPositionHistory(
  spreadsheetId: string,
  accessToken: string,
  snapshot: CachedSnapshot,
  payload: {
    idAnggota: string;
    namaLengkap: string;
    tingkat: string;
    desaKelurahan: string;
    jabatanLama: string;
    jabatanBaru: string;
    status: string;
    keterangan: string;
    actor: string;
  },
): Promise<void> {
  const now = formatTimestamp();
  await appendSupportingRow(spreadsheetId, accessToken, snapshot, SUPPORTING_SHEETS.RIWAYAT_JABATAN, [
    generateUniqueId('RJB'),
    payload.idAnggota,
    payload.namaLengkap,
    payload.tingkat,
    payload.desaKelurahan,
    payload.jabatanLama,
    payload.jabatanBaru,
    now.slice(0, 10),
    payload.status,
    payload.keterangan,
    payload.actor,
    now,
  ]);
}

function findMatchingVillageRow(
  vt: ParsedSheetTable,
  match: { idAnggota?: string; previousIdAnggota?: string; nik?: string; previousNik?: string; namaLengkap?: string; previousNama?: string },
): ParsedSheetTable['rows'][number] | undefined {
  const idCandidates = new Set(
    [match.previousIdAnggota, match.idAnggota]
      .map((v) => normalizeMemberId(v))
      .filter(Boolean),
  );
  if (idCandidates.size > 0) {
    const byId = vt.rows.find((r) => idCandidates.has(normalizeMemberId(getField(r.record, 'idAnggota'))));
    if (byId) return byId;
  }

  // Fallback for legacy village rows whose ID ANGGOTA cell is still blank: exact 16-digit NIK first.
  const nikCandidates = new Set(
    [match.previousNik, match.nik]
      .map((v) => String(v ?? '').replace(/\D/g, ''))
      .filter((v) => v.length === 16),
  );
  if (nikCandidates.size > 0) {
    const byNik = vt.rows.find(
      (r) => !normalizeMemberId(getField(r.record, 'idAnggota')) && nikCandidates.has(getField(r.record, 'nik').replace(/\D/g, '')),
    );
    if (byNik) return byNik;
  }

  // Final fallback: unique exact name match among rows with blank ID ANGGOTA.
  const nameCandidates = [match.previousNama, match.namaLengkap]
    .map((v) => String(v ?? '').trim().toUpperCase())
    .filter(Boolean);
  for (const targetName of nameCandidates) {
    const matches = vt.rows.filter(
      (r) => !normalizeMemberId(getField(r.record, 'idAnggota')) && getField(r.record, 'namaLengkap').trim().toUpperCase() === targetName,
    );
    if (matches.length === 1) return matches[0];
  }
  return undefined;
}

export interface SyncVillageOptions {
  previousDesa?: string;
  previousIdAnggota?: string;
  previousNik?: string;
  previousNama?: string;
  removeFromSheet?: boolean;
}

// Sync a member record into its corresponding village sheet (only if sheet exists and sync setting is enabled).
// Returns a non-fatal warning message if the village sheet could not store ID Anggota cleanly.
export async function syncMemberToVillageSheet(
  spreadsheetId: string,
  accessToken: string,
  snapshot: CachedSnapshot,
  member: AnggotaRecord,
  options: SyncVillageOptions = {},
): Promise<string | null> {
  const syncEnabled = getSettingValue(snapshot, 'sinkron_sheet_wilayah', 'YA').toUpperCase() !== 'TIDAK';
  if (!syncEnabled) return null;

  const { previousDesa, previousIdAnggota, previousNik, previousNama, removeFromSheet = false } = options;

  // If village changed, delete old row from old village sheet
  if (previousDesa && normalizeVillageName(previousDesa) !== normalizeVillageName(member.desaKelurahan)) {
    await removeMemberFromVillageSheet(spreadsheetId, accessToken, snapshot, previousDesa, {
      idAnggota: previousIdAnggota || member.idAnggota,
      nik: previousNik || member.nik,
      namaLengkap: previousNama || member.namaLengkap,
    });
  }

  const targetDesa = normalizeVillageName(member.desaKelurahan);
  if (!targetDesa) return null;

  if (removeFromSheet) {
    await removeMemberFromVillageSheet(spreadsheetId, accessToken, snapshot, targetDesa, {
      idAnggota: previousIdAnggota || member.idAnggota,
      nik: previousNik || member.nik,
      namaLengkap: previousNama || member.namaLengkap,
    });
    return null;
  }

  let vt = parseSheetFromSnapshot(snapshot, targetDesa);
  if (!vt.exists) return null;

  const fields: Partial<Record<SheetFieldName, string>> = {
    ...(member.idAnggota && !member.idAnggotaMissing ? { idAnggota: member.idAnggota } : {}),
    namaLengkap: member.namaLengkap,
    nik: member.nik,
    jenisKelamin: member.jenisKelamin,
    tempatLahir: member.tempatLahir,
    tanggalLahir: member.tanggalLahir,
    umur: member.umur,
    alamatLengkap: member.alamatLengkap,
    rtRw: member.rtRw,
    desaKelurahan: member.desaKelurahan,
    noTelepon: member.noTelepon,
    email: member.email,
    jabatan: member.jabatan,
    tanggalBergabung: member.tanggalBergabung,
    statusKeanggotaan: member.statusKeanggotaan,
    keterangan: member.keterangan,
  };

  try {
    if (vt.headers.length === 0) {
      await writeRangeRaw(spreadsheetId, accessToken, `${quoteSheetName(vt.sheetName)}!A1`, [[...VILLAGE_SHEET_HEADERS]]);
      snapshot.valuesBySheet.set(vt.sheetName, [[...VILLAGE_SHEET_HEADERS]]);
      vt = parseSheetFromSnapshot(snapshot, targetDesa);
    }

    const hasIdCol = findColumnIndex(vt.normalizedHeaders, 'idAnggota') >= 0;
    const existing = findMatchingVillageRow(vt, {
      idAnggota: member.idAnggota,
      previousIdAnggota,
      nik: member.nik,
      previousNik,
      namaLengkap: member.namaLengkap,
      previousNama,
    });

    if (existing) {
      const res = await updateMappedRowPreservingFormulas(spreadsheetId, accessToken, vt, existing.rowNumber, fields);
      if (!hasIdCol) {
        return `Data tersimpan di ANGGOTA, namun sheet wilayah "${vt.sheetName}" tidak memiliki kolom header "ID Anggota".`;
      }
      if (res.skippedFormulaFields.includes('idAnggota')) {
        return `Data tersimpan di ANGGOTA, namun sel ID Anggota di sheet wilayah "${vt.sheetName}" baris ${existing.rowNumber} berisi rumus spreadsheet sehingga tidak ditimpa.`;
      }
      return null;
    }

    const res = await writeAlignedRowsSafely(spreadsheetId, accessToken, snapshot, vt, [
      { no: String(vt.rows.length + 1), ...fields },
    ]);
    if (!hasIdCol) {
      return `Data tersimpan di ANGGOTA, namun sheet wilayah "${vt.sheetName}" tidak memiliki kolom header "ID Anggota".`;
    }
    if (res.skippedFormulaFields.includes('idAnggota')) {
      return `Data tersimpan di ANGGOTA, namun sel ID Anggota di sheet wilayah "${vt.sheetName}" baris ${res.startRow} berisi rumus spreadsheet sehingga tidak ditimpa.`;
    }
    return null;
  } catch (err) {
    console.error(`Failed syncing member ${member.idAnggota} to village sheet ${targetDesa}:`, err);
    return `Data tersimpan di ANGGOTA, namun sinkronisasi ke sheet wilayah "${targetDesa}" gagal (${err instanceof Error ? err.message : 'kesalahan jaringan'}).`;
  }
}

async function removeMemberFromVillageSheet(
  spreadsheetId: string,
  accessToken: string,
  snapshot: CachedSnapshot,
  desa: string,
  match: { idAnggota?: string; nik?: string; namaLengkap?: string },
): Promise<void> {
  const meta = findSheetExact(snapshot.meta, desa);
  if (!meta) return;
  const vt = parseSheetFromSnapshot(snapshot, meta.title);
  const existing = findMatchingVillageRow(vt, match);
  if (existing) {
    try {
      await deleteSheetRow(spreadsheetId, accessToken, meta.sheetId, existing.rowNumber);
    } catch (err) {
      console.error(`Failed deleting ${match.idAnggota || match.namaLengkap} from ${desa}:`, err);
    }
  }
}

// Updates referencing rows across related sheets when a member's real ID Anggota is renamed.
export async function cascadeMemberIdRename(
  spreadsheetId: string,
  accessToken: string,
  snapshot: CachedSnapshot,
  oldId: string,
  newId: string,
): Promise<void> {
  const oldNorm = normalizeMemberId(oldId);
  const newNorm = normalizeMemberId(newId);
  if (!oldNorm || !newNorm || oldNorm === newNorm) return;

  const updates: Array<{ range: string; values: unknown[][] }> = [];
  const collectSheet = async (sheetName: string, field: 'idAnggota' | 'idData', sumberFilter?: string) => {
    const t = parseSheetFromSnapshot(snapshot, sheetName);
    if (!t.exists || t.rows.length === 0) return;
    const colIdx = findColumnIndex(t.normalizedHeaders, field);
    if (colIdx < 0) return;
    const matches = t.rows.filter((r) => {
      if (sumberFilter && getField(r.record, 'sumber').trim().toUpperCase() !== sumberFilter) return false;
      return normalizeMemberId(getField(r.record, field)) === oldNorm;
    });
    if (matches.length === 0) return;
    const minRow = matches[0].rowNumber;
    const maxRow = matches[matches.length - 1].rowNumber;
    const formulas = await getColumnFormulas(spreadsheetId, accessToken, t.sheetName, colIdx, minRow, maxRow);
    const colLetter = columnIndexToLetter(colIdx);
    for (const r of matches) {
      if ((formulas[r.rowNumber - minRow] ?? '').startsWith('=')) continue;
      updates.push({
        range: `${quoteSheetName(t.sheetName)}!${colLetter}${r.rowNumber}`,
        values: [[newNorm]],
      });
    }
  };

  try {
    await collectSheet(CORE_SHEETS.PENGURUS_DPC, 'idAnggota');
    await collectSheet(CORE_SHEETS.PENGURUS_DPRT, 'idAnggota');
    await collectSheet(CORE_SHEETS.DATA_DPC_CIKUPA, 'idAnggota');
    await collectSheet(CORE_SHEETS.DAFTAR_HADIR, 'idAnggota');
    await collectSheet(SUPPORTING_SHEETS.RIWAYAT_JABATAN, 'idAnggota');
    await collectSheet(SUPPORTING_SHEETS.RIWAYAT_PERUBAHAN, 'idData', 'ANGGOTA');
    if (updates.length > 0) {
      await batchWriteRaw(spreadsheetId, accessToken, updates);
    }
  } catch (err) {
    console.error(`Failed cascading ID rename ${oldNorm} -> ${newNorm}:`, err);
  }
}

// Compute enriched village stats respecting user's regional scope
export function computeWilayahStats(
  wilayahList: WilayahRecord[],
  anggotaList: AnggotaRecord[],
  dprtList: PengurusRecord[],
  user: Pick<SafeUser, 'role' | 'wilayahAkses'>,
): WilayahRecord[] {
  const activeMembers = anggotaList.filter((a) => a.statusKeanggotaan !== 'Arsip');
  return wilayahList
    .filter((w) => canAccessVillage(user, w.desaKelurahan))
    .map((w) => {
      const target = normalizeVillageName(w.desaKelurahan);
      const inDesa = activeMembers.filter((a) => a.desaKelurahan === target);
      const dprtCount = dprtList.filter(
        (d) => d.desaKelurahan === target && d.statusPengurus.toLowerCase() === 'aktif',
      ).length;
      return {
        ...w,
        totalAnggota: inDesa.length,
        aktif: inDesa.filter((a) => a.statusKeanggotaan === 'Aktif').length,
        tidakAktif: inDesa.filter((a) => a.statusKeanggotaan === 'Tidak Aktif').length,
        belumVerifikasi: inDesa.filter((a) => a.statusKeanggotaan === 'Belum Verifikasi').length,
        lakiLaki: inDesa.filter((a) => a.jenisKelamin === 'Laki-laki').length,
        perempuan: inDesa.filter((a) => a.jenisKelamin === 'Perempuan').length,
        jumlahDprt: dprtCount,
      };
    });
}
