import crypto from 'node:crypto';
import {
  ALL_EXPECTED_SHEETS,
  APPS_SCRIPT_SPREADSHEET_ID,
  CORE_SHEETS,
  OFFICIAL_VILLAGES,
  SHEET_HEADERS,
  SUPPORTING_SHEETS,
  TARGET_SPREADSHEET_TITLE,
  VILLAGE_SHEET_HEADERS,
  VILLAGE_SHEET_NAMES,
  calculateAge,
  formatTimestamp,
  getVillageCode,
  isAppsScriptSpreadsheetId,
  isTargetSpreadsheetTitle,
  maskNik,
  normalizeGender,
  normalizeKey,
  normalizeMemberId,
  normalizeMemberStatus,
  normalizeText,
  normalizeVillageName,
  toIsoDate,
} from '../src/shared/schema.ts';
import type { AuditReport, SheetAuditItem } from '../src/shared/schema.ts';
import { AppsScriptFetchError, fetchAppsScriptSnapshot } from './appsScript.ts';
import { computeRowVersion, sanitizeRawCellInput } from './security.ts';

const SHEETS_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE_FILES_BASE = 'https://www.googleapis.com/drive/v3/files';
const CACHE_TTL_MS = 15_000;
const MAX_RETRIES = 3;

export class SheetsApiError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 500, code = 'SHEETS_ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function assertNotAppsScriptReadOnly(spreadsheetId: string): void {
  if (isAppsScriptSpreadsheetId(spreadsheetId)) {
    throw new SheetsApiError(
      'Koneksi Google Apps Script bersifat baca saja (read-only). Untuk menambah atau mengubah data, keluar lalu masuk dengan Google Sheets.',
      403,
      'READ_ONLY_APPS_SCRIPT',
    );
  }
}

export interface SheetMeta {
  sheetId: number;
  title: string;
  rowCount: number;
  columnCount: number;
}

export interface SpreadsheetMeta {
  spreadsheetId: string;
  title: string;
  sheets: SheetMeta[];
}

export interface ParsedSheetTable {
  sheetName: string;
  exists: boolean;
  headerRow: number; // 1-based row number in sheet
  headers: string[];
  normalizedHeaders: string[];
  rows: Array<{
    rowNumber: number;
    raw: string[];
    version: string;
    record: Record<string, string>;
  }>;
}

export interface CachedSnapshot {
  fetchedAt: number;
  meta: SpreadsheetMeta;
  valuesBySheet: Map<string, string[][]>;
}

const snapshotCache = new Map<string, CachedSnapshot>();
const locks = new Map<string, Promise<unknown>>();

// Per-spreadsheet mutex queue to prevent race conditions during writes.
export async function withSpreadsheetLock<T>(spreadsheetId: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(spreadsheetId) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queued = prev.then(() => gate);
  locks.set(spreadsheetId, queued);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(spreadsheetId) === queued) {
      locks.delete(spreadsheetId);
    }
  }
}

function snapshotCacheKey(spreadsheetId: string, accessToken: string): string {
  const tokenHash = crypto.createHash('sha256').update(accessToken).digest('hex').slice(0, 16);
  return `${spreadsheetId}::${tokenHash}`;
}

export function invalidateCache(spreadsheetId: string): void {
  const prefix = `${spreadsheetId}::`;
  for (const key of snapshotCache.keys()) {
    if (key.startsWith(prefix)) {
      snapshotCache.delete(key);
    }
  }
}

export function quoteSheetName(name: string): string {
  return `'${name.replace(/'/g, "''")}'`;
}

export function columnIndexToLetter(colIndexZeroBased: number): string {
  let n = colIndexZeroBased + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function sheetsFetch<T>(url: string, accessToken: string, init: RequestInit = {}): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        ...init,
        signal: init.signal ?? AbortSignal.timeout(25_000),
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          ...(init.headers ?? {}),
        },
      });
    } catch (err) {
      const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      if (isTimeout && attempt < MAX_RETRIES) {
        lastError = new SheetsApiError('Koneksi ke Google Sheets terlalu lama (timeout). Silakan coba lagi.', 504, 'UPSTREAM_TIMEOUT');
        await sleep(400 * Math.pow(2, attempt - 1));
        continue;
      }
      throw isTimeout
        ? new SheetsApiError('Koneksi ke Google Sheets terlalu lama (timeout). Silakan coba lagi.', 504, 'UPSTREAM_TIMEOUT')
        : err;
    }

    if (res.ok) {
      return (await res.json()) as T;
    }

    const bodyText = await res.text();
    let apiMessage = `Google Sheets error (${res.status})`;
    let reason = '';
    try {
      const parsed = JSON.parse(bodyText);
      if (parsed?.error?.message) apiMessage = String(parsed.error.message);
      reason = String(
        parsed?.error?.details?.[0]?.reason ??
          parsed?.error?.errors?.[0]?.reason ??
          parsed?.error?.status ??
          '',
      );
    } catch {
      if (bodyText) apiMessage = bodyText.slice(0, 240);
    }
    const shortMessage = apiMessage.replace(/\s+/g, ' ').trim().slice(0, 240);

    if (res.status === 401) {
      throw new SheetsApiError('Sesi Google Anda berakhir. Silakan masuk ulang dengan Google.', 401, 'GOOGLE_UNAUTHORIZED');
    }
    if (res.status === 403) {
      const lower = `${reason} ${shortMessage}`.toLowerCase();
      if (lower.includes('insufficient') || lower.includes('scope')) {
        throw new SheetsApiError(
          'Izin akses Google Sheets belum dicentang. Silakan masuk ulang dengan Google dan centang izin Google Sheets serta Google Drive.',
          403,
          'SHEETS_SCOPE_MISSING',
        );
      }
      throw new SheetsApiError(
        `Akses ke spreadsheet ditolak. Pastikan akun Google Anda memiliki izin akses pada spreadsheet ini. (${shortMessage})`,
        403,
        'GOOGLE_FORBIDDEN',
      );
    }
    if (res.status === 404) {
      throw new SheetsApiError('Spreadsheet tidak ditemukan. Periksa kembali URL atau ID spreadsheet.', 404, 'SPREADSHEET_NOT_FOUND');
    }

    if ((res.status === 429 || res.status >= 500) && attempt < MAX_RETRIES) {
      lastError = new SheetsApiError(shortMessage, res.status);
      await sleep(400 * Math.pow(2, attempt - 1));
      continue;
    }

    throw new SheetsApiError(shortMessage, res.status);
  }
  throw lastError instanceof Error ? lastError : new SheetsApiError('Gagal menghubungi Google Sheets.', 503);
}

export async function getSpreadsheetMeta(spreadsheetId: string, accessToken: string): Promise<SpreadsheetMeta> {
  if (isAppsScriptSpreadsheetId(spreadsheetId)) {
    const snapshot = await loadSnapshot(spreadsheetId, '', false);
    return snapshot.meta;
  }
  const fields = encodeURIComponent('spreadsheetId,properties.title,sheets.properties(sheetId,title,gridProperties.rowCount,gridProperties.columnCount)');
  const data = await sheetsFetch<{
    spreadsheetId: string;
    properties?: { title?: string };
    sheets?: Array<{
      properties?: {
        sheetId?: number;
        title?: string;
        gridProperties?: { rowCount?: number; columnCount?: number };
      };
    }>;
  }>(`${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}?fields=${fields}`, accessToken);

  return {
    spreadsheetId: data.spreadsheetId,
    title: data.properties?.title ?? 'Spreadsheet Organisasi',
    sheets: (data.sheets ?? []).map((s) => ({
      sheetId: s.properties?.sheetId ?? 0,
      title: s.properties?.title ?? '',
      rowCount: s.properties?.gridProperties?.rowCount ?? 0,
      columnCount: s.properties?.gridProperties?.columnCount ?? 0,
    })),
  };
}

export interface DriveSpreadsheetCandidate {
  spreadsheetId: string;
  name: string;
  modifiedTime: string;
  ownerName: string;
  shared: boolean;
  sheetCount?: number;
  matchedVillageCount?: number;
  matchedCoreCount?: number;
  isMatch: boolean;
  isExactTarget?: boolean;
  matchScore: number;
}

export interface UnconvertedExcelFile {
  id: string;
  name: string;
  modifiedTime: string;
}

export interface SpreadsheetDiscoveryResult {
  recommendedId: string | null;
  autoConnect: boolean;
  files: DriveSpreadsheetCandidate[];
  excelCandidates: UnconvertedExcelFile[];
  reason: 'single_match' | 'multiple_matches' | 'no_match' | 'empty';
}

interface RawDriveFile {
  id?: string;
  name?: string;
  modifiedTime?: string;
  shared?: boolean;
  owners?: Array<{ displayName?: string; emailAddress?: string }>;
}

const CORE_MATCH_SHEETS: readonly string[] = [
  CORE_SHEETS.ANGGOTA,
  CORE_SHEETS.PENGURUS_DPC,
  CORE_SHEETS.PENGURUS_DPRT,
  CORE_SHEETS.USERS,
  CORE_SHEETS.DATA_DPC_CIKUPA,
  CORE_SHEETS.JABATAN,
  CORE_SHEETS.DESA_KELURAHAN,
];

export function escapeDriveQueryLiteral(value: string, maxLength = 160): string {
  return String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLength)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

export function scoreSpreadsheetTitle(name: string): number {
  const upper = String(name ?? '').toUpperCase();
  let score = isTargetSpreadsheetTitle(name) ? 1000 : 0;
  if (upper.includes('CIKUPA')) score += 40;
  if (/\bPSI\b/.test(upper) || upper.includes('PARTAI SOLIDARITAS')) score += 30;
  if (upper.includes('DATABASE')) score += 15;
  if (upper.includes('ORGANISASI') || upper.includes('DPC') || upper.includes('ANGGOTA')) score += 10;
  if (upper.includes('TANGERANG')) score += 10;
  return score;
}

export function scoreSpreadsheetStructure(sheetTitles: readonly string[]): {
  matchedVillageCount: number;
  matchedCoreCount: number;
  score: number;
  isMatch: boolean;
} {
  const set = new Set(sheetTitles.map((t) => String(t ?? '').trim().toUpperCase()).filter(Boolean));
  let matchedVillageCount = 0;
  for (const v of VILLAGE_SHEET_NAMES) {
    if (set.has(v.toUpperCase())) matchedVillageCount++;
  }
  let matchedCoreCount = 0;
  for (const c of CORE_MATCH_SHEETS) {
    if (set.has(c.toUpperCase())) matchedCoreCount++;
  }
  const hasPrimaryCore = set.has('ANGGOTA') && set.has('USERS') && set.has('PENGURUS_DPC');
  const isMatch = matchedVillageCount >= 5 || matchedCoreCount >= 4 || hasPrimaryCore;
  return {
    matchedVillageCount,
    matchedCoreCount,
    score: matchedVillageCount * 10 + matchedCoreCount * 8,
    isMatch,
  };
}

async function driveFetch<T>(url: string, accessToken: string): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        signal: AbortSignal.timeout(20_000),
        headers: { Authorization: `Bearer ${accessToken}` },
      });
    } catch (err) {
      const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      if (isTimeout && attempt < MAX_RETRIES) {
        lastError = new SheetsApiError('Koneksi ke Google Drive terlalu lama (timeout). Silakan coba lagi.', 504, 'UPSTREAM_TIMEOUT');
        await sleep(400 * Math.pow(2, attempt - 1));
        continue;
      }
      throw isTimeout
        ? new SheetsApiError('Koneksi ke Google Drive terlalu lama (timeout). Silakan coba lagi.', 504, 'UPSTREAM_TIMEOUT')
        : err;
    }

    if (res.ok) {
      return (await res.json()) as T;
    }

    const bodyText = await res.text();
    let apiMessage = `Google Drive error (${res.status})`;
    let reason = '';
    try {
      const parsed = JSON.parse(bodyText);
      if (parsed?.error?.message) apiMessage = String(parsed.error.message);
      reason = String(
        parsed?.error?.details?.[0]?.reason ??
          parsed?.error?.errors?.[0]?.reason ??
          parsed?.error?.status ??
          '',
      );
    } catch {
      if (bodyText) apiMessage = bodyText.slice(0, 240);
    }
    const shortMessage = apiMessage.replace(/\s+/g, ' ').trim().slice(0, 240);

    if (res.status === 401) {
      throw new SheetsApiError('Sesi Google Anda berakhir. Silakan masuk ulang dengan Google.', 401, 'GOOGLE_UNAUTHORIZED');
    }
    if (res.status === 403) {
      const lower = `${reason} ${shortMessage}`.toLowerCase();
      if (
        lower.includes('accessnotconfigured') ||
        lower.includes('service_disabled') ||
        lower.includes('has not been used in project') ||
        lower.includes('it is disabled')
      ) {
        throw new SheetsApiError(
          `Layanan Google Drive API belum aktif pada proyek Google Cloud Anda. (${shortMessage})`,
          403,
          'DRIVE_API_DISABLED',
        );
      }
      if (lower.includes('insufficient') || lower.includes('scope')) {
        throw new SheetsApiError(
          `Izin melihat daftar Google Drive belum aktif. Silakan masuk ulang dengan Google dan centang akses Google Drive. (${shortMessage})`,
          403,
          'DRIVE_SCOPE_MISSING',
        );
      }
      throw new SheetsApiError(`Tidak dapat membaca daftar Google Drive. (${shortMessage})`, 403, 'DRIVE_FORBIDDEN');
    }

    if ((res.status === 429 || res.status >= 500) && attempt < MAX_RETRIES) {
      lastError = new SheetsApiError(shortMessage, res.status, 'DRIVE_ERROR');
      await sleep(400 * Math.pow(2, attempt - 1));
      continue;
    }

    throw new SheetsApiError(shortMessage, res.status, 'DRIVE_ERROR');
  }
  throw lastError instanceof Error ? lastError : new SheetsApiError('Gagal menghubungi Google Drive.', 503, 'DRIVE_ERROR');
}

export interface DriveShareResult {
  status:
    | 'shared'
    | 'updated'
    | 'already_shared'
    | 'revoked'
    | 'skipped_owner'
    | 'skipped_empty'
    | 'needs_scope'
    | 'forbidden'
    | 'error';
  role?: 'writer' | 'reader';
  email?: string;
  message: string;
}

interface RawDrivePermission {
  id?: string;
  type?: string;
  role?: string;
  emailAddress?: string;
}

export function driveRoleForAppRole(role: string): 'writer' | 'reader' {
  const upper = String(role ?? '').trim().toUpperCase();
  if (upper === 'VIEWER') return 'reader';
  return 'writer';
}

function driveRoleLabel(role: 'writer' | 'reader'): string {
  return role === 'writer' ? 'Editor' : 'Viewer';
}

async function driveRequestRaw<T>(
  url: string,
  accessToken: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(url, {
    method: options.method ?? 'GET',
    signal: AbortSignal.timeout(20_000),
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  if (res.status === 204) {
    return undefined as T;
  }

  const bodyText = await res.text();
  if (res.ok) {
    return (bodyText ? JSON.parse(bodyText) : undefined) as T;
  }

  let apiMessage = `Google Drive error (${res.status})`;
  let reason = '';
  try {
    const parsed = JSON.parse(bodyText);
    if (parsed?.error?.message) apiMessage = String(parsed.error.message);
    reason = String(
      parsed?.error?.details?.[0]?.reason ??
        parsed?.error?.errors?.[0]?.reason ??
        parsed?.error?.status ??
        '',
    );
  } catch {
    if (bodyText) apiMessage = bodyText.slice(0, 240);
  }
  const shortMessage = apiMessage.replace(/\s+/g, ' ').trim().slice(0, 240);

  if (res.status === 401) {
    throw new SheetsApiError('Sesi Google Anda berakhir. Silakan masuk ulang dengan Google.', 401, 'GOOGLE_UNAUTHORIZED');
  }
  if (res.status === 403) {
    const lower = `${reason} ${shortMessage}`.toLowerCase();
    if (lower.includes('insufficient') || lower.includes('scope')) {
      throw new SheetsApiError(
        'Izin otomatis bagikan Google Drive belum aktif. Silakan setujui ulang izin Google Drive.',
        403,
        'DRIVE_SHARE_SCOPE_MISSING',
      );
    }
    throw new SheetsApiError(
      `Tidak memiliki izin untuk membagikan file ini di Google Drive. (${shortMessage})`,
      403,
      'DRIVE_SHARE_FORBIDDEN',
    );
  }
  throw new SheetsApiError(shortMessage, res.status, 'DRIVE_SHARE_ERROR');
}

export async function listSpreadsheetDrivePermissions(
  spreadsheetId: string,
  accessToken: string,
): Promise<RawDrivePermission[]> {
  assertNotAppsScriptReadOnly(spreadsheetId);
  const all: RawDrivePermission[] = [];
  let pageToken = '';
  for (let page = 0; page < 5; page++) {
    const params = new URLSearchParams({
      supportsAllDrives: 'true',
      pageSize: '100',
      fields: 'nextPageToken,permissions(id,type,role,emailAddress)',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const data = await driveRequestRaw<{ nextPageToken?: string; permissions?: RawDrivePermission[] }>(
      `${DRIVE_FILES_BASE}/${encodeURIComponent(spreadsheetId)}/permissions?${params.toString()}`,
      accessToken,
    );
    if (data?.permissions?.length) {
      all.push(...data.permissions);
    }
    if (!data?.nextPageToken) break;
    pageToken = data.nextPageToken;
  }
  return all;
}

export async function syncSpreadsheetDriveShare(
  spreadsheetId: string,
  accessToken: string,
  opts: {
    email: string;
    appRole: string;
    action: 'grant' | 'revoke';
    cachedPermissions?: RawDrivePermission[];
  },
): Promise<DriveShareResult> {
  const email = String(opts.email ?? '').trim().toLowerCase();
  if (!email) {
    return { status: 'skipped_empty', message: 'Tidak ada Email Disetujui untuk dibagikan.' };
  }
  if (!accessToken || isAppsScriptSpreadsheetId(spreadsheetId)) {
    return { status: 'forbidden', email, message: 'Koneksi ini tidak mendukung berbagi file Google Drive secara otomatis.' };
  }

  const targetRole = driveRoleForAppRole(opts.appRole);
  const label = driveRoleLabel(targetRole);

  try {
    const perms = opts.cachedPermissions ?? (await listSpreadsheetDrivePermissions(spreadsheetId, accessToken));
    const existing = perms.find(
      (p) => p.type === 'user' && String(p.emailAddress ?? '').trim().toLowerCase() === email,
    );

    if (opts.action === 'revoke') {
      if (!existing?.id) {
        return { status: 'skipped_empty', email, message: `Email ${email} sudah tidak memiliki akses Drive.` };
      }
      if (existing.role === 'owner') {
        return { status: 'skipped_owner', email, message: `Akses pemilik file (${email}) tidak dapat dicabut.` };
      }
      await driveRequestRaw(
        `${DRIVE_FILES_BASE}/${encodeURIComponent(spreadsheetId)}/permissions/${encodeURIComponent(existing.id)}?supportsAllDrives=true`,
        accessToken,
        { method: 'DELETE' },
      );
      if (opts.cachedPermissions) {
        const idx = opts.cachedPermissions.indexOf(existing);
        if (idx >= 0) opts.cachedPermissions.splice(idx, 1);
      }
      return { status: 'revoked', email, message: `Akses Google Drive untuk ${email} otomatis dicabut.` };
    }

    // Grant or update role
    if (existing?.id) {
      if (existing.role === 'owner') {
        return { status: 'skipped_owner', role: 'writer', email, message: `${email} adalah pemilik file spreadsheet.` };
      }
      if (existing.role === targetRole) {
        return {
          status: 'already_shared',
          role: targetRole,
          email,
          message: `File spreadsheet sudah dibagikan ke ${email} sebagai ${label}.`,
        };
      }
      await driveRequestRaw(
        `${DRIVE_FILES_BASE}/${encodeURIComponent(spreadsheetId)}/permissions/${encodeURIComponent(existing.id)}?supportsAllDrives=true&fields=id,role,emailAddress`,
        accessToken,
        { method: 'PATCH', body: { role: targetRole } },
      );
      existing.role = targetRole;
      return {
        status: 'updated',
        role: targetRole,
        email,
        message: `Hak akses Google Drive untuk ${email} otomatis diubah menjadi ${label}.`,
      };
    }

    const created = await driveRequestRaw<RawDrivePermission>(
      `${DRIVE_FILES_BASE}/${encodeURIComponent(spreadsheetId)}/permissions?supportsAllDrives=true&sendNotificationEmail=true&fields=id,role,emailAddress`,
      accessToken,
      {
        method: 'POST',
        body: {
          type: 'user',
          role: targetRole,
          emailAddress: email,
        },
      },
    );
    if (opts.cachedPermissions && created) {
      opts.cachedPermissions.push(created);
    }
    return {
      status: 'shared',
      role: targetRole,
      email,
      message: `Spreadsheet otomatis dibagikan ke ${email} sebagai ${label}.`,
    };
  } catch (err) {
    if (err instanceof SheetsApiError) {
      if (err.code === 'DRIVE_SHARE_SCOPE_MISSING') {
        return { status: 'needs_scope', role: targetRole, email, message: err.message };
      }
      if (err.code === 'DRIVE_SHARE_FORBIDDEN') {
        return { status: 'forbidden', role: targetRole, email, message: err.message };
      }
      return { status: 'error', role: targetRole, email, message: err.message };
    }
    return {
      status: 'error',
      role: targetRole,
      email,
      message: err instanceof Error ? err.message : 'Gagal membagikan file di Google Drive.',
    };
  }
}

function mapRawDriveFile(file: RawDriveFile): DriveSpreadsheetCandidate | null {
  if (!file.id) return null;
  const name = file.name?.trim() || 'Spreadsheet Tanpa Nama';
  const owner = file.owners?.[0];
  return {
    spreadsheetId: file.id,
    name,
    modifiedTime: file.modifiedTime ?? '',
    ownerName: owner?.displayName?.trim() || owner?.emailAddress?.trim() || '',
    shared: Boolean(file.shared),
    isMatch: false,
    isExactTarget: isTargetSpreadsheetTitle(name),
    matchScore: scoreSpreadsheetTitle(name),
  };
}

async function queryDriveFiles(accessToken: string, q: string, pageSize: number): Promise<RawDriveFile[]> {
  const params = new URLSearchParams({
    q,
    pageSize: String(pageSize),
    orderBy: 'modifiedTime desc',
    includeItemsFromAllDrives: 'true',
    supportsAllDrives: 'true',
    fields: 'files(id,name,modifiedTime,shared,owners(displayName,emailAddress))',
  });
  const data = await driveFetch<{ files?: RawDriveFile[] }>(`${DRIVE_FILES_BASE}?${params.toString()}`, accessToken);
  return data.files ?? [];
}

export async function listDriveSpreadsheets(accessToken: string, search?: string): Promise<DriveSpreadsheetCandidate[]> {
  const escaped = escapeDriveQueryLiteral(search ?? '', 80);
  const baseQ = "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false";
  const q = escaped ? `${baseQ} and name contains '${escaped}'` : baseQ;
  const raw = await queryDriveFiles(accessToken, q, 30);
  return raw.map(mapRawDriveFile).filter((f): f is DriveSpreadsheetCandidate => f !== null);
}

export async function discoverDatabaseSpreadsheets(
  accessToken: string,
  search?: string,
): Promise<SpreadsheetDiscoveryResult> {
  const trimmedSearch = String(search ?? '').trim();
  if (trimmedSearch) {
    const files = await listDriveSpreadsheets(accessToken, trimmedSearch);
    return {
      recommendedId: null,
      autoConnect: false,
      files,
      excelCandidates: [],
      reason: files.length > 0 ? 'no_match' : 'empty',
    };
  }

  const sheetMime = "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false";
  const targetExactEscaped = escapeDriveQueryLiteral(TARGET_SPREADSHEET_TITLE, 160);
  const targetQ = `${sheetMime} and (name = '${targetExactEscaped}' or (name contains 'PARTAI SOLIDARITAS' and name contains 'CIKUPA') or (name contains 'DATABASE ORGANISASI' and name contains 'CIKUPA'))`;
  const namedQ = `${sheetMime} and (name contains 'PSI' or name contains 'Cikupa' or name contains 'DATABASE ORGANISASI')`;
  const excelQ =
    "(mimeType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' or mimeType='application/vnd.ms-excel') and trashed=false and (name contains 'PSI' or name contains 'Cikupa' or name contains 'DATABASE ORGANISASI')";

  const [recentRaw, targetRaw, namedRaw, excelRaw] = await Promise.all([
    queryDriveFiles(accessToken, sheetMime, 30),
    queryDriveFiles(accessToken, targetQ, 20).catch(() => [] as RawDriveFile[]),
    queryDriveFiles(accessToken, namedQ, 15).catch(() => [] as RawDriveFile[]),
    queryDriveFiles(accessToken, excelQ, 10).catch(() => [] as RawDriveFile[]),
  ]);

  const byId = new Map<string, DriveSpreadsheetCandidate>();
  for (const raw of [...targetRaw, ...namedRaw, ...recentRaw]) {
    const mapped = mapRawDriveFile(raw);
    if (mapped && !byId.has(mapped.spreadsheetId)) {
      byId.set(mapped.spreadsheetId, mapped);
    }
  }

  const excelCandidates: UnconvertedExcelFile[] = excelRaw
    .filter((f): f is RawDriveFile & { id: string } => Boolean(f.id))
    .map((f) => ({
      id: f.id,
      name: f.name?.trim() || 'File Excel',
      modifiedTime: f.modifiedTime ?? '',
    }))
    .sort(
      (a, b) =>
        Number(isTargetSpreadsheetTitle(b.name)) - Number(isTargetSpreadsheetTitle(a.name)) ||
        b.modifiedTime.localeCompare(a.modifiedTime),
    );

  const candidates = [...byId.values()].sort(
    (a, b) => b.matchScore - a.matchScore || b.modifiedTime.localeCompare(a.modifiedTime),
  );

  // Inspect tab names (lightweight metadata only) for up to 8 top candidates to verify PSI Cikupa schema.
  const toInspect = candidates.slice(0, 8);
  const inspected = await Promise.allSettled(
    toInspect.map((c) => getSpreadsheetMeta(c.spreadsheetId, accessToken)),
  );

  for (let i = 0; i < toInspect.length; i++) {
    const outcome = inspected[i];
    if (outcome.status === 'rejected') {
      if (outcome.reason instanceof SheetsApiError && (outcome.reason.status === 401 || outcome.reason.code === 'SHEETS_SCOPE_MISSING')) {
        throw outcome.reason;
      }
      continue;
    }
    const meta = outcome.value;
    const struct = scoreSpreadsheetStructure(meta.sheets.map((s) => s.title));
    toInspect[i].sheetCount = meta.sheets.length;
    toInspect[i].matchedVillageCount = struct.matchedVillageCount;
    toInspect[i].matchedCoreCount = struct.matchedCoreCount;
    toInspect[i].isMatch = struct.isMatch;
    toInspect[i].matchScore = struct.score + scoreSpreadsheetTitle(toInspect[i].name);
  }

  candidates.sort(
    (a, b) =>
      Number(Boolean(b.isExactTarget)) - Number(Boolean(a.isExactTarget)) ||
      Number(b.isMatch) - Number(a.isMatch) ||
      b.matchScore - a.matchScore ||
      b.modifiedTime.localeCompare(a.modifiedTime),
  );

  const exactMatches = candidates.filter((c) => c.isExactTarget);
  if (exactMatches.length === 1) {
    return {
      recommendedId: exactMatches[0].spreadsheetId,
      autoConnect: true,
      files: candidates,
      excelCandidates,
      reason: 'single_match',
    };
  }
  if (exactMatches.length > 1) {
    const exactStructured = exactMatches.filter((c) => c.isMatch);
    if (exactStructured.length === 1) {
      return {
        recommendedId: exactStructured[0].spreadsheetId,
        autoConnect: true,
        files: candidates,
        excelCandidates,
        reason: 'single_match',
      };
    }
    return {
      recommendedId: exactMatches[0].spreadsheetId,
      autoConnect: false,
      files: candidates,
      excelCandidates,
      reason: 'multiple_matches',
    };
  }

  const matches = candidates.filter((c) => c.isMatch);
  if (matches.length === 1) {
    return {
      recommendedId: matches[0].spreadsheetId,
      autoConnect: true,
      files: candidates,
      excelCandidates,
      reason: 'single_match',
    };
  }
  if (matches.length > 1) {
    return {
      recommendedId: matches[0].spreadsheetId,
      autoConnect: false,
      files: candidates,
      excelCandidates,
      reason: 'multiple_matches',
    };
  }
  return {
    recommendedId: null,
    autoConnect: false,
    files: candidates,
    excelCandidates,
    reason: candidates.length > 0 ? 'no_match' : 'empty',
  };
}

export async function loadSnapshot(
  spreadsheetId: string,
  accessToken: string,
  forceRefresh = false,
): Promise<CachedSnapshot> {
  if (isAppsScriptSpreadsheetId(spreadsheetId)) {
    const key = `${APPS_SCRIPT_SPREADSHEET_ID}::server`;
    const existing = snapshotCache.get(key);
    if (!forceRefresh && existing && Date.now() - existing.fetchedAt < CACHE_TTL_MS) {
      return existing;
    }
    try {
      const snapshot = await fetchAppsScriptSnapshot();
      snapshotCache.set(key, snapshot);
      return snapshot;
    } catch (err) {
      if (err instanceof AppsScriptFetchError) {
        throw new SheetsApiError(err.message, err.status, err.code);
      }
      throw err;
    }
  }

  const key = snapshotCacheKey(spreadsheetId, accessToken);
  const existing = snapshotCache.get(key);
  if (!forceRefresh && existing && Date.now() - existing.fetchedAt < CACHE_TTL_MS) {
    return existing;
  }

  const meta = await getSpreadsheetMeta(spreadsheetId, accessToken);
  const valuesBySheet = new Map<string, string[][]>();

  // Fetch all sheet ranges in batched requests (max 25 per call to avoid URL length limits)
  const chunkSize = 20;
  for (let i = 0; i < meta.sheets.length; i += chunkSize) {
    const chunk = meta.sheets.slice(i, i + chunkSize);
    const params = new URLSearchParams({
      valueRenderOption: 'FORMATTED_VALUE',
      dateTimeRenderOption: 'FORMATTED_STRING',
    });
    for (const s of chunk) {
      const lastCol = columnIndexToLetter(Math.max(25, Math.min((s.columnCount || 26) - 1, 51)));
      params.append('ranges', `${quoteSheetName(s.title)}!A1:${lastCol}5000`);
    }
    const res = await sheetsFetch<{
      valueRanges?: Array<{ range?: string; values?: unknown[][] }>;
    }>(`${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchGet?${params.toString()}`, accessToken);

    (res.valueRanges ?? []).forEach((vr, idx) => {
      const sheetTitle = chunk[idx]?.title;
      if (!sheetTitle) return;
      const rows = (vr.values ?? []).map((r) => r.map((c) => String(c ?? '')));
      valuesBySheet.set(sheetTitle, rows);
    });
  }

  const snapshot: CachedSnapshot = {
    fetchedAt: Date.now(),
    meta,
    valuesBySheet,
  };
  snapshotCache.set(key, snapshot);
  return snapshot;
}

export function findSheetExact(meta: SpreadsheetMeta, expectedName: string): SheetMeta | undefined {
  const target = expectedName.trim().toUpperCase();
  return meta.sheets.find((s) => s.title.trim().toUpperCase() === target);
}

// Header alias matcher for resilient column reading
const FIELD_ALIASES = {
  no: ['NO', 'NOMOR', 'NUM'],
  idAnggota: [
    'IDANGGOTA',
    'NOIDANGGOTA',
    'NOMORIDANGGOTA',
    'NOANGGOTA',
    'NOMORANGGOTA',
    'KODEANGGOTA',
    'IDANGGOTAPSI',
    'IDANGGOTAKTA',
    'IDANGGOTAMANUAL',
    'IDKADER',
    'NOKADER',
    'NOMORKADER',
    'IDPENGURUS',
    'IDKTA',
    'NOKTA',
    'NOMORKTA',
    'KTA',
    'NOID',
  ],
  namaLengkap: ['NAMALENGKAP', 'NAMA', 'NAMAANGGOTA', 'NAMAKADER'],
  nik: ['NIK', 'NOKTP', 'KTP', 'NOMORINDUKKEPENDUDUKAN'],
  jenisKelamin: ['JENISKELAMIN', 'JK', 'GENDER', 'KELAMIN'],
  tempatLahir: ['TEMPATLAHIR', 'TMPLAHIR', 'KOTALAHIR'],
  tanggalLahir: ['TANGGALLAHIR', 'TGLLAHIR', 'LAHIR'],
  umur: ['UMUR', 'USIA', 'AGE'],
  alamatLengkap: ['ALAMATLENGKAP', 'ALAMAT', 'ALAMATDOMISILI'],
  rtRw: ['RTRW', 'RT', 'RW'],
  desaKelurahan: ['DESAKELURAHAN', 'DESA', 'KELURAHAN', 'WILAYAH', 'ASALDESA'],
  noTelepon: ['NOTELEPONWA', 'NOTELEPON', 'NOTELP', 'NOHP', 'NOHPWA', 'WA', 'WHATSAPP', 'TELEPON', 'HP', 'NOMORHP'],
  email: ['EMAIL', 'SUREL', 'ALAMATEMAIL', 'EMAILDISETUJUI', 'EMAILAKSES', 'EMAILGOOGLE', 'APPROVEDEMAIL'],
  jabatan: ['JABATAN', 'JABATANORGANISASI', 'NAMAJABATAN', 'POSISI'],
  tanggalBergabung: ['TANGGALBERGABUNG', 'TGLBERGABUNG', 'TGLGABUNG', 'BERGABUNG'],
  statusKeanggotaan: ['STATUSKEANGGOTAAN', 'STATUSANGGOTA', 'STATUS'],
  statusPengurus: ['STATUSPENGURUS', 'STATUS', 'STATUSJABATAN'],
  keterangan: ['KETERANGAN', 'KET', 'CATATAN', 'NOTES'],
  // Users
  idUser: ['IDUSER', 'IDPENGGUNA', 'USERID'],
  username: ['USERNAME', 'NAMAPENGGUNA', 'USER'],
  passwordHash: ['PASSWORDHASH', 'PASSWORD', 'SANDI', 'KATASANDI'],
  role: ['ROLE', 'PERAN', 'HAKAKSES'],
  tingkatAkses: ['TINGKATAKSES', 'TINGKAT', 'LEVEL'],
  wilayahAkses: ['WILAYAHAKSES', 'WILAYAH', 'DESAKELURAHAN'],
  statusAkun: ['STATUSAKUN', 'STATUS'],
  terakhirLogin: ['TERAKHIRLOGIN', 'LASTLOGIN'],
  dibuatPada: ['DIBUATPADA', 'CREATEDAT', 'TANGGALDIBUAT'],
  // Desa
  kodeDesa: ['KODEDESA', 'KODE', 'IDDESA', 'KODEWILAYAH'],
  kecamatan: ['KECAMATAN', 'KEC'],
  kabupaten: ['KABUPATEN', 'KAB', 'KABKOTA'],
  // Jabatan
  idJabatan: ['IDJABATAN', 'KODEJABATAN'],
  tingkat: ['TINGKAT', 'LEVEL', 'STRUKTUR'],
  namaJabatan: ['NAMAJABATAN', 'JABATAN'],
  urutan: ['URUTAN', 'ORDER', 'NO'],
  status: ['STATUS', 'STATUSA'],
  // Rapat
  idRapat: ['IDRAPAT', 'IDKEGIATAN', 'KODERAPAT'],
  judulRapat: ['JUDULRAPAT', 'NAMARAPAT', 'JUDUL', 'NAMAGEGIATAN', 'NAMAKEGIATAN'],
  jenisRapat: ['JENISRAPAT', 'JENIS', 'KATEGORI', 'JENISKEGIATAN'],
  tanggal: ['TANGGAL', 'TGL', 'TANGGALRAPAT'],
  waktu: ['WAKTU', 'JAM', 'PUKUL'],
  tempat: ['TEMPAT', 'LOKASI', 'TEMPATRAPAT'],
  agenda: ['AGENDA', 'AGENDARAPAT'],
  penanggungJawab: ['PENANGGUNGJAWAB', 'PJ', 'PIC'],
  hasilRapat: ['HASILRAPAT', 'HASIL', 'KEPUTUSAN'],
  notulen: ['NOTULEN', 'NOTULENSI', 'RINGKASAN'],
  statusRapat: ['STATUSRAPAT', 'STATUS'],
  // Kehadiran
  idKehadiran: ['IDKEHADIRAN', 'IDABSENSI', 'IDABSEN'],
  statusKehadiran: ['STATUSKEHADIRAN', 'KEHADIRAN', 'STATUS'],
  jamKehadiran: ['JAMKEHADIRAN', 'JAMHADIR', 'WAKTUHADIR'],
  catatan: ['CATATAN', 'KETERANGAN'],
  dicatatOleh: ['DICATATOLEH', 'PETUGAS', 'INPUTOLEH'],
  // Log
  timestamp: ['TIMESTAMP', 'WAKTU', 'TANGGALWAKTU'],
  aksi: ['AKSI', 'ACTION', 'JENISAKSI'],
  sumber: ['SUMBER', 'MODUL', 'SHEET'],
  // Pengaturan
  kunci: ['KUNCI', 'KEY', 'PARAMETER', 'NAMA'],
  nilai: ['NILAI', 'VALUE', 'ISI'],
  diperbaruiPada: ['DIPERBARUIPADA', 'UPDATEDAT'],
  diperbaruiOleh: ['DIPERBARUIOLEH', 'UPDATEDBY'],
  // Riwayat
  idRiwayat: ['IDRIWAYAT', 'ID'],
  jabatanLama: ['JABATANLAMA'],
  jabatanBaru: ['JABATANBARU'],
  tanggalEfektif: ['TANGGALEFEKTIF', 'TANGGAL'],
  idData: ['IDDATA', 'RECORDID'],
  dataSebelum: ['DATASEBELUM'],
  dataSesudah: ['DATASESUDAH'],
  diubahOleh: ['DIUBAHOLEH'],
  // Backup
  idBackup: ['IDBACKUP', 'ID'],
  jumlahSheet: ['JUMLAHSHEET'],
  totalRecord: ['TOTALRECORD'],
  tipe: ['TIPE', 'JENIS'],
} as const satisfies Record<string, readonly string[]>;

export type SheetFieldName = keyof typeof FIELD_ALIASES;

const ID_ANGGOTA_PREFIXES = [
  'IDANGGOTA',
  'NOIDANGGOTA',
  'NOMORIDANGGOTA',
  'NOANGGOTA',
  'NOMORANGGOTA',
  'KODEANGGOTA',
  'IDKADER',
  'IDPENGURUS',
  'IDKTA',
  'NOKTA',
  'NOMORKTA',
] as const;

const NON_MEMBER_ID_SHEET_MARKERS = new Set([
  'USERNAME',
  'PASSWORDHASH',
  'IDRIWAYAT',
  'JABATANLAMA',
  'DATASEBELUM',
  'IDBACKUP',
  'JUMLAHSHEET',
  'KUNCI',
  'IDRAPAT',
  'IDKEHADIRAN',
  'IDJABATAN',
]);

const ALL_KNOWN_ALIASES = new Set<string>(Object.values(FIELD_ALIASES).flat());

function matchesBareIdAsMember(keys: readonly string[]): boolean {
  return !keys.some((k) => NON_MEMBER_ID_SHEET_MARKERS.has(k));
}

function matchesIdAnggotaPrefix(key: string): boolean {
  return ID_ANGGOTA_PREFIXES.some((prefix) => key.startsWith(prefix));
}

export function detectHeaderRow(rawRows: string[][], expectedHeaders: readonly string[]): number {
  if (rawRows.length === 0) return 0;
  const expectedNorm = new Set(expectedHeaders.map(normalizeKey));
  let bestIdx = 0;
  let bestScore = -1;
  const limit = Math.min(rawRows.length, 20);

  for (let i = 0; i < limit; i++) {
    const row = rawRows[i];
    if (!row || row.length === 0) continue;
    const seen = new Set<string>();
    let score = 0;
    for (const cell of row) {
      const k = normalizeKey(cell);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      if (expectedNorm.has(k)) {
        score += 3;
      } else if (ALL_KNOWN_ALIASES.has(k) || matchesIdAnggotaPrefix(k)) {
        score += 2;
      } else if (
        k.includes('NAMA') ||
        k.includes('ANGGOTA') ||
        k === 'NIK' ||
        k.includes('JABATAN') ||
        k.includes('STATUS') ||
        k.includes('USERNAME') ||
        k.includes('DESA') ||
        k.includes('TIMESTAMP') ||
        k.includes('RAPAT') ||
        k.includes('KUNCI')
      ) {
        score += 1;
      }
    }
    if (score > bestScore && score >= 2) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestScore >= 2 ? bestIdx : 0;
}

function isSummaryOrEmptyRow(raw: string[]): boolean {
  const nonEmpty = raw.map((c) => c.trim()).filter(Boolean);
  if (nonEmpty.length === 0) return true;
  const first = nonEmpty[0].toUpperCase();
  if (first === 'TOTAL' || first === 'JUMLAH' || first.startsWith('CATATAN:') || first.startsWith('SUBTOTAL')) {
    return true;
  }
  return false;
}

export function getExpectedHeaders(sheetName: string): readonly string[] {
  const upper = sheetName.trim().toUpperCase();
  if (SHEET_HEADERS[sheetName]) return SHEET_HEADERS[sheetName];
  if (SHEET_HEADERS[upper]) return SHEET_HEADERS[upper];
  if (VILLAGE_SHEET_NAMES.includes(upper)) return VILLAGE_SHEET_HEADERS;
  return [];
}

export function parseSheetFromSnapshot(snapshot: CachedSnapshot, expectedSheetName: string): ParsedSheetTable {
  const meta = findSheetExact(snapshot.meta, expectedSheetName);
  if (!meta) {
    return {
      sheetName: expectedSheetName,
      exists: false,
      headerRow: 1,
      headers: [],
      normalizedHeaders: [],
      rows: [],
    };
  }
  const rawRows = snapshot.valuesBySheet.get(meta.title) ?? [];
  const expected = getExpectedHeaders(expectedSheetName);
  if (rawRows.length === 0) {
    return {
      sheetName: meta.title,
      exists: true,
      headerRow: 1,
      headers: [],
      normalizedHeaders: [],
      rows: [],
    };
  }
  const headerIdx = detectHeaderRow(rawRows, expected);
  const rawHeaderRow = rawRows[headerIdx] ?? [];
  const prevHeaderRow = headerIdx > 0 ? (rawRows[headerIdx - 1] ?? []) : [];
  const prevNonEmptyCount = prevHeaderRow.filter((c) => c.trim().length > 0).length;
  const headerWidth = Math.max(rawHeaderRow.length, prevNonEmptyCount >= 2 ? prevHeaderRow.length : 0);
  // Inherit vertically merged 2-row headers (e.g., B4:B5 = "ID ANGGOTA" leaves B5 empty in Sheets API).
  const headers: string[] = [];
  for (let c = 0; c < headerWidth; c++) {
    let cell = (rawHeaderRow[c] ?? '').trim();
    if (!cell && headerIdx > 0) {
      const above = (prevHeaderRow[c] ?? '').trim();
      const aboveKey = normalizeKey(above);
      if (above && above.length <= 40 && (ALL_KNOWN_ALIASES.has(aboveKey) || matchesIdAnggotaPrefix(aboveKey))) {
        cell = above;
      }
    }
    headers.push(cell);
  }
  const normalizedHeaders = headers.map(normalizeKey);
  const rows: ParsedSheetTable['rows'] = [];

  for (let i = headerIdx + 1; i < rawRows.length; i++) {
    const raw = rawRows[i] ?? [];
    if (isSummaryOrEmptyRow(raw)) continue;
    // Skip rows where only the auto-number column ("NO") is filled (common in pre-numbered Excel sheets!)
    const meaningful = raw.filter((cell, idx) => {
      const k = normalizedHeaders[idx] ?? '';
      if (k === 'NO' || k === 'NOMOR') return false;
      return cell.trim().length > 0;
    });
    if (meaningful.length === 0) continue;

    const record: Record<string, string> = {};
    for (let c = 0; c < normalizedHeaders.length; c++) {
      const k = normalizedHeaders[c];
      if (k) {
        record[k] = (raw[c] ?? '').trim();
      }
    }
    rows.push({
      rowNumber: i + 1,
      raw,
      version: computeRowVersion(headers.map((_, idx) => raw[idx] ?? '')),
      record,
    });
  }

  return {
    sheetName: meta.title,
    exists: true,
    headerRow: headerIdx + 1,
    headers,
    normalizedHeaders,
    rows,
  };
}

export function getField(record: Record<string, string>, fieldName: SheetFieldName): string {
  const aliases = FIELD_ALIASES[fieldName] ?? [normalizeKey(fieldName)];
  for (const alias of aliases) {
    if (record[alias] !== undefined && record[alias] !== '') {
      return record[alias];
    }
  }
  if (fieldName === 'idAnggota') {
    const keys = Object.keys(record);
    for (const k of keys) {
      if (matchesIdAnggotaPrefix(k) && record[k] !== '') {
        return record[k];
      }
    }
    if (record['ID'] !== undefined && record['ID'] !== '' && matchesBareIdAsMember(keys)) {
      return record['ID'];
    }
  }
  return '';
}

export function findColumnIndex(normalizedHeaders: string[], fieldName: SheetFieldName): number {
  const aliases = FIELD_ALIASES[fieldName] ?? [normalizeKey(fieldName)];
  for (const alias of aliases) {
    const idx = normalizedHeaders.indexOf(alias);
    if (idx >= 0) return idx;
  }
  if (fieldName === 'idAnggota') {
    const prefixIdx = normalizedHeaders.findIndex((h) => h && matchesIdAnggotaPrefix(h));
    if (prefixIdx >= 0) return prefixIdx;
    if (matchesBareIdAsMember(normalizedHeaders)) {
      const bareIdx = normalizedHeaders.indexOf('ID');
      if (bareIdx >= 0) return bareIdx;
    }
  }
  return -1;
}

export function requireIdAnggotaColumn(table: ParsedSheetTable): number {
  const idx = findColumnIndex(table.normalizedHeaders, 'idAnggota');
  if (idx >= 0) return idx;
  const preview = table.headers.filter(Boolean).slice(0, 6).join(', ') || 'kosong';
  throw new SheetsApiError(
    `Kolom "ID Anggota" tidak ditemukan pada sheet "${table.sheetName}" (header terdeteksi di baris ${table.headerRow}: ${preview}). Pastikan terdapat kolom berjudul "ID Anggota" pada baris header sheet tersebut.`,
    422,
    'MISSING_ID_ANGGOTA_COLUMN',
  );
}

export async function ensureSheetWithHeaders(
  spreadsheetId: string,
  accessToken: string,
  sheetName: string,
  headers: readonly string[],
): Promise<{ created: boolean; actualTitle: string }> {
  assertNotAppsScriptReadOnly(spreadsheetId);
  const meta = await getSpreadsheetMeta(spreadsheetId, accessToken);
  const existing = findSheetExact(meta, sheetName);
  if (!existing) {
    await sheetsFetch(`${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: {
                title: sheetName,
                gridProperties: { frozenRowCount: 1 },
              },
            },
          },
        ],
      }),
    });
    await writeRangeRaw(spreadsheetId, accessToken, `${quoteSheetName(sheetName)}!A1`, [
      [...headers],
    ]);
    invalidateCache(spreadsheetId);
    return { created: true, actualTitle: sheetName };
  }

  // Check if sheet is empty or only contains single-cell title banners; if so, write headers without overwriting titles.
  const check = await sheetsFetch<{ values?: unknown[][] }>(
    `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${quoteSheetName(existing.title)}!A1:Z30`)}`,
    accessToken,
  );
  const sampleRows = (check.values ?? []).map((r) => r.map((c) => String(c ?? '').trim()));
  const nonEmptyRows = sampleRows.filter((r) => r.some((c) => c !== ''));
  if (nonEmptyRows.length === 0) {
    await writeRangeRaw(spreadsheetId, accessToken, `${quoteSheetName(existing.title)}!A1`, [
      [...headers],
    ]);
    invalidateCache(spreadsheetId);
  } else if (headers.length >= 2 && nonEmptyRows.every((r) => r.filter((c) => c !== '').length <= 1)) {
    const targetRow = sampleRows.length + 1;
    await writeRangeRaw(spreadsheetId, accessToken, `${quoteSheetName(existing.title)}!A${targetRow}`, [
      [...headers],
    ]);
    invalidateCache(spreadsheetId);
  }
  return { created: false, actualTitle: existing.title };
}

export async function writeRangeRaw(
  spreadsheetId: string,
  accessToken: string,
  range: string,
  values: unknown[][],
  valueInputOption: 'RAW' | 'USER_ENTERED' = 'RAW',
): Promise<void> {
  assertNotAppsScriptReadOnly(spreadsheetId);
  const sanitized =
    valueInputOption === 'RAW'
      ? values.map((row) => row.map(sanitizeRawCellInput))
      : values;
  await sheetsFetch(
    `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=${valueInputOption}`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({ range, majorDimension: 'ROWS', values: sanitized }),
    },
  );
}

export async function batchWriteRaw(
  spreadsheetId: string,
  accessToken: string,
  data: Array<{ range: string; values: unknown[][] }>,
): Promise<void> {
  assertNotAppsScriptReadOnly(spreadsheetId);
  if (data.length === 0) return;
  const chunkSize = 400;
  for (let i = 0; i < data.length; i += chunkSize) {
    const slice = data.slice(i, i + chunkSize);
    await sheetsFetch(`${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: slice.map((item) => ({
          range: item.range,
          majorDimension: 'ROWS',
          values: item.values.map((r) => r.map(sanitizeRawCellInput)),
        })),
      }),
    });
  }
}

export async function appendRowsRaw(
  spreadsheetId: string,
  accessToken: string,
  sheetName: string,
  rows: unknown[][],
  headerRow = 1,
): Promise<void> {
  assertNotAppsScriptReadOnly(spreadsheetId);
  if (rows.length === 0) return;
  const sanitized = rows.map((r) => r.map(sanitizeRawCellInput));
  const range = `${quoteSheetName(sheetName)}!A${headerRow}`;
  await sheetsFetch(
    `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ majorDimension: 'ROWS', values: sanitized }),
    },
  );
}

export async function clearRange(
  spreadsheetId: string,
  accessToken: string,
  range: string,
): Promise<void> {
  assertNotAppsScriptReadOnly(spreadsheetId);
  await sheetsFetch(
    `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:clear`,
    accessToken,
    { method: 'POST', body: '{}' },
  );
}

export async function deleteSheetRow(
  spreadsheetId: string,
  accessToken: string,
  sheetId: number,
  rowNumberOneBased: number,
): Promise<void> {
  assertNotAppsScriptReadOnly(spreadsheetId);
  await sheetsFetch(`${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      requests: [
        {
          deleteDimension: {
            range: {
              sheetId,
              dimension: 'ROWS',
              startIndex: rowNumberOneBased - 1,
              endIndex: rowNumberOneBased,
            },
          },
        },
      ],
    }),
  });
}

async function ensureSheetRowCapacity(
  spreadsheetId: string,
  accessToken: string,
  meta: SheetMeta | undefined,
  requiredRowCount: number,
): Promise<void> {
  assertNotAppsScriptReadOnly(spreadsheetId);
  if (!meta || meta.rowCount <= 0 || meta.rowCount >= requiredRowCount) return;
  const extra = Math.max(requiredRowCount - meta.rowCount, 50);
  await sheetsFetch(`${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      requests: [
        {
          appendDimension: {
            sheetId: meta.sheetId,
            dimension: 'ROWS',
            length: extra,
          },
        },
      ],
    }),
  });
  meta.rowCount += extra;
}

async function insertEmptyRowsAt(
  spreadsheetId: string,
  accessToken: string,
  meta: SheetMeta,
  startRowOneBased: number,
  count: number,
  inheritFromBefore: boolean,
): Promise<void> {
  assertNotAppsScriptReadOnly(spreadsheetId);
  await sheetsFetch(`${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      requests: [
        {
          insertDimension: {
            range: {
              sheetId: meta.sheetId,
              dimension: 'ROWS',
              startIndex: startRowOneBased - 1,
              endIndex: startRowOneBased - 1 + count,
            },
            inheritFromBefore,
          },
        },
      ],
    }),
  });
  meta.rowCount += count;
}

export async function getRangeFormulas(
  spreadsheetId: string,
  accessToken: string,
  sheetName: string,
  startRow: number,
  endRow: number,
  colCount: number,
): Promise<string[][]> {
  if (isAppsScriptSpreadsheetId(spreadsheetId)) return [];
  if (endRow < startRow || colCount <= 0) return [];
  const endCol = columnIndexToLetter(Math.max(colCount - 1, 0));
  const range = `${quoteSheetName(sheetName)}!A${startRow}:${endCol}${endRow}`;
  const res = await sheetsFetch<{ values?: unknown[][] }>(
    `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueRenderOption=FORMULA`,
    accessToken,
  );
  return (res.values ?? []).map((row) => row.map((c) => String(c ?? '')));
}

export async function getColumnFormulas(
  spreadsheetId: string,
  accessToken: string,
  sheetName: string,
  colIdxZeroBased: number,
  startRow: number,
  endRow: number,
): Promise<string[]> {
  if (isAppsScriptSpreadsheetId(spreadsheetId)) return [];
  if (endRow < startRow || colIdxZeroBased < 0) return [];
  const colLetter = columnIndexToLetter(colIdxZeroBased);
  const range = `${quoteSheetName(sheetName)}!${colLetter}${startRow}:${colLetter}${endRow}`;
  const res = await sheetsFetch<{ values?: unknown[][] }>(
    `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueRenderOption=FORMULA`,
    accessToken,
  );
  return (res.values ?? []).map((row) => String(row[0] ?? ''));
}

export async function getRowFormulas(
  spreadsheetId: string,
  accessToken: string,
  sheetName: string,
  rowNumber: number,
  colCount: number,
): Promise<string[]> {
  const rows = await getRangeFormulas(spreadsheetId, accessToken, sheetName, rowNumber, rowNumber, colCount);
  return rows[0] ?? [];
}

// Updates only non-formula columns mapped to existing sheet headers (preserves extra columns & spreadsheet formulas!).
export async function updateMappedRowPreservingFormulas(
  spreadsheetId: string,
  accessToken: string,
  table: ParsedSheetTable,
  rowNumber: number,
  fieldValues: Partial<Record<SheetFieldName, string>>,
  options: { throwOnFormulaFields?: SheetFieldName[] } = {},
): Promise<{ updatedFields: string[]; skippedFormulaFields: string[]; missingFields: string[] }> {
  const formulas = await getRowFormulas(spreadsheetId, accessToken, table.sheetName, rowNumber, table.headers.length);
  const updates: Array<{ range: string; values: unknown[][] }> = [];
  const updatedFields: string[] = [];
  const skippedFormulaFields: string[] = [];
  const missingFields: string[] = [];
  const protectedSet = new Set<string>(options.throwOnFormulaFields ?? []);

  for (const [field, val] of Object.entries(fieldValues)) {
    if (val === undefined) continue;
    const colIdx = findColumnIndex(table.normalizedHeaders, field as SheetFieldName);
    if (colIdx < 0) {
      missingFields.push(field);
      continue;
    }
    const existingFormula = formulas[colIdx] ?? '';
    if (existingFormula.startsWith('=')) {
      if (protectedSet.has(field)) {
        const colLetter = columnIndexToLetter(colIdx);
        throw new SheetsApiError(
          `Sel ${colLetter}${rowNumber} pada sheet "${table.sheetName}" berisi rumus spreadsheet (${existingFormula.slice(0, 40)}). Hapus rumus pada sel tersebut jika ingin menyimpan ID Anggota secara manual.`,
          422,
          'FORMULA_PROTECTED_CELL',
        );
      }
      // Never overwrite an existing spreadsheet formula!
      skippedFormulaFields.push(field);
      continue;
    }
    const colLetter = columnIndexToLetter(colIdx);
    updates.push({
      range: `${quoteSheetName(table.sheetName)}!${colLetter}${rowNumber}`,
      values: [[val]],
    });
    updatedFields.push(field);
  }

  await batchWriteRaw(spreadsheetId, accessToken, updates);
  return { updatedFields, skippedFormulaFields, missingFields };
}

// Builds a full row aligned to existing headers (or default headers if empty)
export function buildAlignedRow(
  headers: readonly string[],
  fieldValues: Partial<Record<SheetFieldName, string>>,
): string[] {
  const norm = headers.map(normalizeKey);
  const row = new Array<string>(headers.length).fill('');
  for (const [field, val] of Object.entries(fieldValues)) {
    if (val === undefined) continue;
    const idx = findColumnIndex(norm, field as SheetFieldName);
    if (idx >= 0) row[idx] = sanitizeRawCellInput(val);
  }
  return row;
}

// Finds first truly empty row below headerRow, ignoring pre-filled "NO" cells and trailing summary rows.
export function findNextInsertRow(snapshot: CachedSnapshot, table: ParsedSheetTable): number {
  const rawRows = snapshot.valuesBySheet.get(table.sheetName) ?? [];
  const noIdx = findColumnIndex(table.normalizedHeaders, 'no');
  let lastDataRow = table.headerRow;
  for (let i = table.headerRow; i < rawRows.length; i++) {
    const r = rawRows[i] ?? [];
    if (isSummaryOrEmptyRow(r)) continue;
    const hasMeaningful = r.some((cell, idx) => idx !== noIdx && cell.trim() !== '');
    if (hasMeaningful) {
      lastDataRow = i + 1;
    }
  }
  return lastDataRow + 1;
}

// Writes rows at an explicit A{row}:{endCol}{row} range to avoid Google Sheets :append column-shifting
// when column A is empty or row-offsetting below pre-numbered blank template rows.
export async function writeAlignedRowsSafely(
  spreadsheetId: string,
  accessToken: string,
  snapshot: CachedSnapshot,
  table: ParsedSheetTable,
  records: Array<Partial<Record<SheetFieldName, string>>>,
  options: { throwOnFormulaFields?: SheetFieldName[] } = {},
): Promise<{ startRow: number; writtenCount: number; skippedFormulaFields: string[] }> {
  if (records.length === 0) {
    return { startRow: table.headerRow + 1, writtenCount: 0, skippedFormulaFields: [] };
  }
  const headers = table.headers.length ? table.headers : [...getExpectedHeaders(table.sheetName)];
  if (headers.length === 0) {
    throw new SheetsApiError(`Header sheet "${table.sheetName}" kosong.`, 422, 'MISSING_HEADERS');
  }
  const normHeaders = headers.map(normalizeKey);
  const startRow = findNextInsertRow(snapshot, table);
  const endRow = startRow + records.length - 1;
  const rawRows = snapshot.valuesBySheet.get(table.sheetName) ?? [];
  const sheetMeta = findSheetExact(snapshot.meta, table.sheetName);

  // If a summary/footer row (e.g. TOTAL) occupies the target slot, insert blank rows above it first.
  let overlapsNonEmpty = false;
  for (let r = startRow - 1; r <= endRow - 1; r++) {
    const existing = rawRows[r] ?? [];
    if (isSummaryOrEmptyRow(existing) && existing.some((c) => c.trim() !== '')) {
      overlapsNonEmpty = true;
      break;
    }
  }
  if (overlapsNonEmpty && sheetMeta) {
    await insertEmptyRowsAt(spreadsheetId, accessToken, sheetMeta, startRow, records.length, startRow > table.headerRow + 1);
    while (rawRows.length < startRow - 1) rawRows.push([]);
    rawRows.splice(startRow - 1, 0, ...Array.from({ length: records.length }, () => [] as string[]));
  } else {
    await ensureSheetRowCapacity(spreadsheetId, accessToken, sheetMeta, endRow);
  }

  const formulaRows = await getRangeFormulas(spreadsheetId, accessToken, table.sheetName, startRow, endRow, headers.length);
  const hasAnyFormula = formulaRows.some((fr) => fr.some((c) => c.startsWith('=')));
  const protectedSet = new Set<string>(options.throwOnFormulaFields ?? []);
  const skippedSet = new Set<string>();

  if (hasAnyFormula) {
    const updates: Array<{ range: string; values: unknown[][] }> = [];
    for (let i = 0; i < records.length; i++) {
      const targetRow = startRow + i;
      const fr = formulaRows[i] ?? [];
      for (const [field, val] of Object.entries(records[i])) {
        if (val === undefined) continue;
        const colIdx = findColumnIndex(normHeaders, field as SheetFieldName);
        if (colIdx < 0) continue;
        const existingFormula = fr[colIdx] ?? '';
        if (existingFormula.startsWith('=')) {
          if (protectedSet.has(field)) {
            const colLetter = columnIndexToLetter(colIdx);
            throw new SheetsApiError(
              `Sel ${colLetter}${targetRow} pada sheet "${table.sheetName}" berisi rumus spreadsheet (${existingFormula.slice(0, 40)}). Hapus rumus pada sel tersebut jika ingin menyimpan ID Anggota secara manual.`,
              422,
              'FORMULA_PROTECTED_CELL',
            );
          }
          skippedSet.add(field);
          continue;
        }
        updates.push({
          range: `${quoteSheetName(table.sheetName)}!${columnIndexToLetter(colIdx)}${targetRow}`,
          values: [[val]],
        });
      }
    }
    await batchWriteRaw(spreadsheetId, accessToken, updates);
  } else {
    const alignedRows = records.map((rec) => buildAlignedRow(headers, rec));
    const endCol = columnIndexToLetter(Math.max(headers.length - 1, 0));
    await writeRangeRaw(
      spreadsheetId,
      accessToken,
      `${quoteSheetName(table.sheetName)}!A${startRow}:${endCol}${endRow}`,
      alignedRows,
      'RAW',
    );
  }

  // Keep in-memory snapshot rows aligned so consecutive writes within one lock never overwrite each other.
  while (rawRows.length < endRow) rawRows.push([]);
  for (let i = 0; i < records.length; i++) {
    rawRows[startRow - 1 + i] = buildAlignedRow(headers, records[i]);
  }
  snapshot.valuesBySheet.set(table.sheetName, rawRows);

  return { startRow, writtenCount: records.length, skippedFormulaFields: [...skippedSet] };
}

// Creates a fresh, properly structured 26-sheet PSI DPC Cikupa database spreadsheet.
export async function createNewDatabaseSpreadsheet(
  accessToken: string,
  title = TARGET_SPREADSHEET_TITLE,
): Promise<SpreadsheetMeta> {
  const coreOrder = [
    CORE_SHEETS.DASHBOARD,
    CORE_SHEETS.USERS,
    CORE_SHEETS.PENGURUS_DPC,
    CORE_SHEETS.PENGURUS_DPRT,
    CORE_SHEETS.ANGGOTA,
    CORE_SHEETS.DESA_KELURAHAN,
    CORE_SHEETS.DAFTAR_HADIR,
    CORE_SHEETS.RAPAT,
    CORE_SHEETS.JABATAN,
    CORE_SHEETS.LOG_AKTIVITAS,
    CORE_SHEETS.PENGATURAN,
    CORE_SHEETS.DATA_DPC_CIKUPA,
    ...VILLAGE_SHEET_NAMES,
    SUPPORTING_SHEETS.RIWAYAT_JABATAN,
    SUPPORTING_SHEETS.RIWAYAT_PERUBAHAN,
    SUPPORTING_SHEETS.BACKUP_LOG,
  ];

  const created = await sheetsFetch<{ spreadsheetId: string }>(SHEETS_BASE, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      properties: {
        title,
        locale: 'id_ID',
        timeZone: 'Asia/Jakarta',
      },
      sheets: coreOrder.map((name, idx) => ({
        properties: {
          title: name,
          index: idx,
          gridProperties: {
            frozenRowCount: name === CORE_SHEETS.DASHBOARD ? 0 : 1,
          },
        },
      })),
    }),
  });

  const sid = created.spreadsheetId;
  const now = formatTimestamp();
  const valueUpdates: Array<{ range: string; values: unknown[][] }> = [];

  for (const [name, headers] of Object.entries(SHEET_HEADERS)) {
    valueUpdates.push({
      range: `${quoteSheetName(name)}!A1`,
      values: [[...headers]],
    });
  }

  for (const vName of VILLAGE_SHEET_NAMES) {
    valueUpdates.push({
      range: `${quoteSheetName(vName)}!A1`,
      values: [[...VILLAGE_SHEET_HEADERS]],
    });
  }

  // Populate the 14 official Cikupa villages (real master region data, NOT fake members)
  valueUpdates.push({
    range: `${quoteSheetName(CORE_SHEETS.DESA_KELURAHAN)}!A2`,
    values: OFFICIAL_VILLAGES.map((v) => [
      v.kode,
      v.nama,
      'CIKUPA',
      'KABUPATEN TANGERANG',
      'Aktif',
      '',
    ]),
  });

  // Minimal official settings defaults
  valueUpdates.push({
    range: `${quoteSheetName(CORE_SHEETS.PENGATURAN)}!A2`,
    values: [
      ['nama_organisasi', 'Partai Solidaritas Indonesia (PSI)', 'Nama resmi organisasi', now, 'SISTEM'],
      ['nama_dpc', 'DPC Kecamatan Cikupa – Kabupaten Tangerang', 'Tingkat kepengurusan', now, 'SISTEM'],
      ['alamat_sekretariat', 'Kecamatan Cikupa, Kabupaten Tangerang, Banten', 'Alamat sekretariat DPC', now, 'SISTEM'],
      ['sinkron_sheet_wilayah', 'YA', 'Sinkronkan otomatis data ANGGOTA ke 14 sheet wilayah', now, 'SISTEM'],
      ['sinkron_data_dpc', 'YA', 'Sinkronkan otomatis PENGURUS_DPC ke DATA DPC CIKUPA', now, 'SISTEM'],
      ['prefix_id_anggota', 'PSI-CKP', 'Awalan otomatis ID Anggota', now, 'SISTEM'],
    ],
  });

  await batchWriteRaw(sid, accessToken, valueUpdates);

  // Dashboard summary with real formulas pointing to ANGGOTA & PENGURUS_DPC
  const dashRows: unknown[][] = [
    ['PARTAI SOLIDARITAS INDONESIA (PSI)'],
    ['DEWAN PENGURUS CABANG (DPC) KECAMATAN CIKUPA – KABUPATEN TANGERANG'],
    ['SISTEM DATABASE KEANGGOTAAN DAN STRUKTUR ORGANISASI TERPADU'],
    [''],
    ['TOTAL ANGGOTA', 'PENGURUS DPC', 'PENGURUS DPRt', 'AKTIF', 'BELUM VERIFIKASI', 'TIDAK AKTIF', 'LAKI-LAKI', 'PEREMPUAN'],
    [
      '=COUNTIFS(ANGGOTA!B2:B,"<>",ANGGOTA!O2:O,"<>Arsip")',
      '=COUNTA(PENGURUS_DPC!B2:B)',
      '=COUNTA(PENGURUS_DPRT!B2:B)',
      '=COUNTIF(ANGGOTA!O2:O,"Aktif")',
      '=COUNTIF(ANGGOTA!O2:O,"Belum Verifikasi")',
      '=COUNTIF(ANGGOTA!O2:O,"Tidak Aktif")',
      '=COUNTIFS(ANGGOTA!D2:D,"Laki-laki",ANGGOTA!O2:O,"<>Arsip")',
      '=COUNTIFS(ANGGOTA!D2:D,"Perempuan",ANGGOTA!O2:O,"<>Arsip")',
    ],
    [''],
    ['NO', 'DESA / KELURAHAN', 'KODE', 'TOTAL', 'AKTIF', 'BELUM VERIFIKASI', 'TIDAK AKTIF', 'LAKI-LAKI', 'PEREMPUAN'],
    ...OFFICIAL_VILLAGES.map((v, i) => [
      i + 1,
      v.nama,
      v.kode,
      `=COUNTIFS(ANGGOTA!J2:J,"${v.nama}",ANGGOTA!O2:O,"<>Arsip")`,
      `=COUNTIFS(ANGGOTA!J2:J,"${v.nama}",ANGGOTA!O2:O,"Aktif")`,
      `=COUNTIFS(ANGGOTA!J2:J,"${v.nama}",ANGGOTA!O2:O,"Belum Verifikasi")`,
      `=COUNTIFS(ANGGOTA!J2:J,"${v.nama}",ANGGOTA!O2:O,"Tidak Aktif")`,
      `=COUNTIFS(ANGGOTA!J2:J,"${v.nama}",ANGGOTA!D2:D,"Laki-laki",ANGGOTA!O2:O,"<>Arsip")`,
      `=COUNTIFS(ANGGOTA!J2:J,"${v.nama}",ANGGOTA!D2:D,"Perempuan",ANGGOTA!O2:O,"<>Arsip")`,
    ]),
  ];
  await writeRangeRaw(sid, accessToken, `${quoteSheetName(CORE_SHEETS.DASHBOARD)}!A1`, dashRows, 'USER_ENTERED');

  return getSpreadsheetMeta(sid, accessToken);
}

// Performs a complete live audit of the connected Google Spreadsheet (Tahap 1 live audit).
export async function auditSpreadsheet(spreadsheetId: string, accessToken: string): Promise<AuditReport> {
  const snapshot = await loadSnapshot(spreadsheetId, accessToken, true);
  const meta = snapshot.meta;

  // Fetch formulas for the first 30 rows of each sheet to detect formula presence safely without huge payloads
  const formulaCountBySheet = new Map<string, number>();
  const chunkSize = 20;
  for (let i = 0; !isAppsScriptSpreadsheetId(spreadsheetId) && i < meta.sheets.length; i += chunkSize) {
    const chunk = meta.sheets.slice(i, i + chunkSize);
    const params = new URLSearchParams({ valueRenderOption: 'FORMULA' });
    for (const s of chunk) {
      params.append('ranges', `${quoteSheetName(s.title)}!A1:R40`);
    }
    const res = await sheetsFetch<{ valueRanges?: Array<{ values?: unknown[][] }> }>(
      `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchGet?${params.toString()}`,
      accessToken,
    );
    (res.valueRanges ?? []).forEach((vr, idx) => {
      const title = chunk[idx]?.title;
      if (!title) return;
      let count = 0;
      for (const row of vr.values ?? []) {
        for (const cell of row) {
          if (typeof cell === 'string' && cell.startsWith('=')) count++;
        }
      }
      formulaCountBySheet.set(title, count);
    });
  }

  const coreSet = new Set<string>(Object.values(CORE_SHEETS));
  const villageSet = new Set<string>(VILLAGE_SHEET_NAMES);
  const supportSet = new Set<string>(Object.values(SUPPORTING_SHEETS));

  const sheets: SheetAuditItem[] = [];
  const processed = new Set<string>();

  const inspectOne = (name: string) => {
    const upper = name.toUpperCase();
    if (processed.has(upper)) return;
    processed.add(upper);

    const found = findSheetExact(meta, name);
    const category: SheetAuditItem['category'] =
      upper === CORE_SHEETS.INPUT_DATA_ANGGOTA
        ? 'referensi'
        : villageSet.has(upper)
          ? 'wilayah'
          : supportSet.has(upper)
            ? 'pendukung'
            : coreSet.has(upper)
              ? 'inti'
              : 'lainnya';

    if (!found) {
      sheets.push({
        name,
        category,
        exists: false,
        headerRow: 0,
        headers: [],
        rowCount: 0,
        hasFormulas: false,
        formulaCount: 0,
        status: 'tidak_ada',
        notes: category === 'pendukung' ? 'Opsional, dapat dibuat otomatis untuk jejak audit.' : 'Sheet belum tersedia di spreadsheet.',
      });
      return;
    }

    const parsed = parseSheetFromSnapshot(snapshot, found.title);
    const fCount = formulaCountBySheet.get(found.title) ?? 0;
    let status: SheetAuditItem['status'] = parsed.rows.length > 0 ? 'terisi' : 'kosong';
    let notes = '';
    if (category === 'referensi') {
      status = 'referensi';
      notes = 'Lembar panduan/input lama, tidak ditimpa aplikasi.';
    } else if (upper === CORE_SHEETS.DASHBOARD) {
      notes = fCount > 0 ? 'Berisi formula rekapitulasi, dijaga tetap utuh.' : 'Sheet ringkasan.';
    } else if (parsed.headers.length === 0) {
      notes = 'Header belum terisi.';
    } else if (parsed.rows.length === 0) {
      notes = 'Header siap, belum ada baris data.';
    } else {
      notes = `${parsed.rows.length} baris data terdeteksi (header baris ${parsed.headerRow}).`;
    }

    sheets.push({
      name: found.title,
      category,
      exists: true,
      headerRow: parsed.headerRow,
      headers: parsed.headers.filter(Boolean),
      rowCount: parsed.rows.length,
      hasFormulas: fCount > 0,
      formulaCount: fCount,
      status,
      notes,
    });
  };

  for (const s of ALL_EXPECTED_SHEETS) inspectOne(s);
  for (const s of Object.values(SUPPORTING_SHEETS)) inspectOne(s);
  for (const s of meta.sheets) inspectOne(s.title);

  // Detect duplicate IDs, duplicate NIKs, blank IDs/statuses, missing ID headers, and unmigrated rows
  const memberSheetsRequiringId = [
    CORE_SHEETS.ANGGOTA,
    CORE_SHEETS.PENGURUS_DPC,
    CORE_SHEETS.PENGURUS_DPRT,
    CORE_SHEETS.DATA_DPC_CIKUPA,
    ...VILLAGE_SHEET_NAMES,
  ];
  const sheetsMissingIdHeader: string[] = [];
  for (const sName of memberSheetsRequiringId) {
    const pt = parseSheetFromSnapshot(snapshot, sName);
    if (pt.exists && pt.headers.length > 0 && findColumnIndex(pt.normalizedHeaders, 'idAnggota') < 0) {
      sheetsMissingIdHeader.push(pt.sheetName);
    }
  }

  const anggotaTable = parseSheetFromSnapshot(snapshot, CORE_SHEETS.ANGGOTA);
  const masterIds = new Set<string>();
  const masterNiks = new Set<string>();
  const masterNameDesa = new Set<string>();
  let blankStatusCount = 0;
  let blankMasterIdCount = 0;

  const idLocations = new Map<string, string[]>();
  const nikLocations = new Map<string, string[]>();

  const track = (map: Map<string, string[]>, key: string, loc: string) => {
    if (!key) return;
    const arr = map.get(key) ?? [];
    arr.push(loc);
    map.set(key, arr);
  };

  for (const r of anggotaTable.rows) {
    const id = getField(r.record, 'idAnggota').toUpperCase();
    const nik = getField(r.record, 'nik').replace(/\D/g, '');
    const nama = getField(r.record, 'namaLengkap').toUpperCase();
    const desa = normalizeVillageName(getField(r.record, 'desaKelurahan'));
    const rawStatus = getField(r.record, 'statusKeanggotaan').trim();
    if (!rawStatus) blankStatusCount++;
    if (id) {
      masterIds.add(id);
      track(idLocations, id, `ANGGOTA:${r.rowNumber}`);
    } else if (nama) {
      blankMasterIdCount++;
    }
    if (nik) {
      masterNiks.add(nik);
      track(nikLocations, nik, `ANGGOTA:${r.rowNumber}`);
    }
    if (nama) masterNameDesa.add(`${nama}::${desa}`);
  }

  let villageTotalCount = 0;
  let unmigratedVillageRows = 0;
  let blankVillageIdCount = 0;
  for (const vName of VILLAGE_SHEET_NAMES) {
    const vt = parseSheetFromSnapshot(snapshot, vName);
    if (!vt.exists) continue;
    for (const r of vt.rows) {
      const nama = getField(r.record, 'namaLengkap').trim();
      if (!nama) continue;
      villageTotalCount++;
      const id = getField(r.record, 'idAnggota').toUpperCase();
      if (!id) blankVillageIdCount++;
      const nik = getField(r.record, 'nik').replace(/\D/g, '');
      const rawStatus = getField(r.record, 'statusKeanggotaan').trim();
      if (!rawStatus && anggotaTable.rows.length === 0) blankStatusCount++;
      const matched =
        (id && masterIds.has(id)) ||
        (nik && masterNiks.has(nik)) ||
        masterNameDesa.has(`${nama.toUpperCase()}::${vName}`);
      if (!matched) unmigratedVillageRows++;
      // Track duplicates strictly across village sheets only if master is empty
      if (anggotaTable.rows.length === 0) {
        if (id) track(idLocations, id, `${vName}:${r.rowNumber}`);
        if (nik) track(nikLocations, nik, `${vName}:${r.rowNumber}`);
      }
    }
  }

  const dpcTable = parseSheetFromSnapshot(snapshot, CORE_SHEETS.PENGURUS_DPC);
  const dprtTable = parseSheetFromSnapshot(snapshot, CORE_SHEETS.PENGURUS_DPRT);
  let blankPengurusIdCount = 0;
  for (const r of [...dpcTable.rows, ...dprtTable.rows]) {
    if (getField(r.record, 'namaLengkap').trim() && !getField(r.record, 'idAnggota').trim()) {
      blankPengurusIdCount++;
    }
  }
  const legacyDpcTable = parseSheetFromSnapshot(snapshot, CORE_SHEETS.DATA_DPC_CIKUPA);
  const dpcKeys = new Set(
    dpcTable.rows.map((r) => (getField(r.record, 'idAnggota') || getField(r.record, 'namaLengkap')).toUpperCase()),
  );
  let unmigratedDpcRows = 0;
  for (const r of legacyDpcTable.rows) {
    const nama = getField(r.record, 'namaLengkap').trim();
    if (!nama) continue;
    const key = (getField(r.record, 'idAnggota') || nama).toUpperCase();
    if (!dpcKeys.has(key)) unmigratedDpcRows++;
  }

  const duplicateIds = [...idLocations.entries()]
    .filter(([, locs]) => locs.length > 1)
    .map(([id, locations]) => ({ id, locations }));

  const duplicateNiks = [...nikLocations.entries()]
    .filter(([, locs]) => locs.length > 1)
    .map(([nik, locations]) => ({ nikMasked: maskNik(nik), count: locations.length, locations }));

  const missingCoreSheets = Object.values(CORE_SHEETS).filter(
    (s) => s !== CORE_SHEETS.INPUT_DATA_ANGGOTA && !findSheetExact(meta, s),
  );
  const missingVillageSheets = VILLAGE_SHEET_NAMES.filter((s) => !findSheetExact(meta, s));
  const missingSupportingSheets = Object.values(SUPPORTING_SHEETS).filter((s) => !findSheetExact(meta, s));

  const anomalies: string[] = [];
  if (sheetsMissingIdHeader.length > 0) {
    anomalies.push(`Kolom header "ID Anggota" tidak terdeteksi pada sheet: ${sheetsMissingIdHeader.join(', ')}.`);
  }
  if (blankMasterIdCount > 0) {
    anomalies.push(`${blankMasterIdCount} baris di sheet ANGGOTA belum memiliki ID Anggota.`);
  }
  if (blankVillageIdCount > 0) {
    anomalies.push(`${blankVillageIdCount} baris di 14 sheet wilayah belum memiliki ID Anggota.`);
  }
  if (blankPengurusIdCount > 0) {
    anomalies.push(`${blankPengurusIdCount} baris di sheet PENGURUS_DPC/PENGURUS_DPRT belum memiliki ID Anggota.`);
  }
  if (unmigratedVillageRows > 0) {
    anomalies.push(`${unmigratedVillageRows} baris kader di sheet wilayah belum termigrasi ke sheet master ANGGOTA.`);
  }
  if (unmigratedDpcRows > 0) {
    anomalies.push(`${unmigratedDpcRows} baris pengurus di DATA DPC CIKUPA belum termigrasi ke PENGURUS_DPC.`);
  }
  if (blankStatusCount > 0) {
    anomalies.push(`${blankStatusCount} data anggota memiliki kolom Status Keanggotaan kosong (otomatis diperlakukan sebagai Belum Verifikasi saat migrasi).`);
  }
  if (duplicateIds.length > 0) {
    anomalies.push(`Ditemukan ${duplicateIds.length} ID Anggota ganda.`);
  }
  if (duplicateNiks.length > 0) {
    anomalies.push(`Ditemukan ${duplicateNiks.length} NIK ganda.`);
  }
  if (missingSupportingSheets.length > 0) {
    anomalies.push(`Sheet pendukung (${missingSupportingSheets.join(', ')}) belum dibuat.`);
  }

  return {
    spreadsheetTitle: meta.title,
    auditedAt: formatTimestamp(),
    totalSheets: meta.sheets.length,
    sheets,
    missingCoreSheets,
    missingVillageSheets,
    missingSupportingSheets,
    masterAnggotaCount: anggotaTable.rows.length,
    villageTotalCount,
    unmigratedVillageRows,
    unmigratedDpcRows,
    blankStatusCount,
    blankMasterIdCount,
    blankVillageIdCount,
    blankPengurusIdCount,
    sheetsMissingIdHeader,
    duplicateIds,
    duplicateNiks,
    anomalies,
  };
}

export async function generateNextMemberId(
  snapshot: CachedSnapshot,
  desaNama: string,
  extraUsedIds?: Set<string>,
): Promise<string> {
  const settingsTable = parseSheetFromSnapshot(snapshot, CORE_SHEETS.PENGATURAN);
  const prefixRow = settingsTable.rows.find((r) => getField(r.record, 'kunci') === 'prefix_id_anggota');
  const prefix = ((prefixRow ? getField(prefixRow.record, 'nilai') : '') || 'PSI-CKP').trim().toUpperCase();
  const kode = getVillageCode(desaNama);
  const base = `${prefix}-${kode}-`;

  const used = new Set<string>(extraUsedIds ?? []);
  const collectFrom = (sheetName: string) => {
    const t = parseSheetFromSnapshot(snapshot, sheetName);
    for (const r of t.rows) {
      const id = normalizeMemberId(getField(r.record, 'idAnggota'));
      if (id) used.add(id);
    }
  };
  collectFrom(CORE_SHEETS.ANGGOTA);
  collectFrom(CORE_SHEETS.PENGURUS_DPC);
  collectFrom(CORE_SHEETS.PENGURUS_DPRT);
  for (const vName of VILLAGE_SHEET_NAMES) collectFrom(vName);

  let maxSeq = 0;
  for (const id of used) {
    const upper = id.toUpperCase();
    if (upper.startsWith(base)) {
      const num = parseInt(upper.slice(base.length), 10);
      if (Number.isFinite(num) && num > maxSeq) maxSeq = num;
    }
  }

  let next = maxSeq + 1;
  let candidate = `${base}${String(next).padStart(4, '0')}`;
  while (used.has(candidate)) {
    next++;
    candidate = `${base}${String(next).padStart(4, '0')}`;
  }
  return candidate;
}

// Safely migrates unmigrated rows from 14 village sheets -> ANGGOTA and DATA DPC CIKUPA -> PENGURUS_DPC.
export async function migrateLegacyData(
  spreadsheetId: string,
  accessToken: string,
  actorUsername: string,
  options: { fillMissingStatus?: boolean; backfillIdsToVillageSheets?: boolean } = {},
): Promise<{
  migratedAnggota: number;
  migratedDpc: number;
  skippedDuplicates: number;
  populatedDesa: number;
  backfilledIds: number;
}> {
  await ensureSheetWithHeaders(spreadsheetId, accessToken, CORE_SHEETS.ANGGOTA, SHEET_HEADERS[CORE_SHEETS.ANGGOTA]);
  await ensureSheetWithHeaders(spreadsheetId, accessToken, CORE_SHEETS.PENGURUS_DPC, SHEET_HEADERS[CORE_SHEETS.PENGURUS_DPC]);
  await ensureSheetWithHeaders(spreadsheetId, accessToken, CORE_SHEETS.DESA_KELURAHAN, SHEET_HEADERS[CORE_SHEETS.DESA_KELURAHAN]);

  const snapshot = await loadSnapshot(spreadsheetId, accessToken, true);

  // Ensure 14 official villages exist in DESA_KELURAHAN if empty
  const desaTable = parseSheetFromSnapshot(snapshot, CORE_SHEETS.DESA_KELURAHAN);
  let populatedDesa = 0;
  if (desaTable.rows.length === 0) {
    const dHeaders = desaTable.headers.length ? desaTable.headers : [...SHEET_HEADERS[CORE_SHEETS.DESA_KELURAHAN]];
    const dRows = OFFICIAL_VILLAGES.map((v) =>
      buildAlignedRow(dHeaders, {
        kodeDesa: v.kode,
        desaKelurahan: v.nama,
        kecamatan: 'CIKUPA',
        kabupaten: 'KABUPATEN TANGERANG',
        status: 'Aktif',
        keterangan: '',
      }),
    );
    await appendRowsRaw(spreadsheetId, accessToken, desaTable.sheetName, dRows, desaTable.headerRow);
    populatedDesa = dRows.length;
  }

  const anggotaTable = parseSheetFromSnapshot(snapshot, CORE_SHEETS.ANGGOTA);
  const usedIds = new Set<string>();
  const usedNiks = new Set<string>();
  const usedNameDesa = new Set<string>();
  const idByNik = new Map<string, string>();
  const idByNameDesa = new Map<string, string | null>();

  for (const r of anggotaTable.rows) {
    const id = normalizeMemberId(getField(r.record, 'idAnggota'));
    const nik = getField(r.record, 'nik').replace(/\D/g, '');
    const nama = getField(r.record, 'namaLengkap').trim().toUpperCase();
    const desa = normalizeVillageName(getField(r.record, 'desaKelurahan'));
    if (id) usedIds.add(id);
    if (nik) {
      usedNiks.add(nik);
      if (id && !idByNik.has(nik)) idByNik.set(nik, id);
    }
    if (nama) {
      const ndKey = `${nama}::${desa}`;
      usedNameDesa.add(ndKey);
      if (id) {
        idByNameDesa.set(ndKey, idByNameDesa.has(ndKey) ? null : id);
      }
    }
  }

  const newAnggotaRecords: Array<Partial<Record<SheetFieldName, string>>> = [];
  const backfillUpdates: Array<{ range: string; values: unknown[][] }> = [];
  let skippedDuplicates = 0;
  let backfilledIds = 0;

  for (const vName of VILLAGE_SHEET_NAMES) {
    const vt = parseSheetFromSnapshot(snapshot, vName);
    if (!vt.exists || vt.rows.length === 0) continue;
    const idColIdx = findColumnIndex(vt.normalizedHeaders, 'idAnggota');
    let idColFormulas: string[] = [];
    if (options.backfillIdsToVillageSheets && idColIdx >= 0) {
      const maxRow = vt.rows[vt.rows.length - 1].rowNumber;
      idColFormulas = await getColumnFormulas(spreadsheetId, accessToken, vt.sheetName, idColIdx, vt.headerRow + 1, maxRow);
    }
    const isFormulaAt = (rowNumber: number) =>
      (idColFormulas[rowNumber - (vt.headerRow + 1)] ?? '').startsWith('=');

    for (const r of vt.rows) {
      const nama = normalizeText(getField(r.record, 'namaLengkap'));
      if (!nama) continue;
      let id = normalizeMemberId(getField(r.record, 'idAnggota'));
      const nik = normalizeText(getField(r.record, 'nik')).replace(/\D/g, '');
      const ndKey = `${nama.toUpperCase()}::${vName}`;

      if ((id && usedIds.has(id)) || (nik && usedNiks.has(nik)) || usedNameDesa.has(ndKey)) {
        // Also backfill missing village ID for rows that were already migrated to ANGGOTA earlier.
        if (!id && options.backfillIdsToVillageSheets && idColIdx >= 0 && !isFormulaAt(r.rowNumber)) {
          const matchedId = (nik ? idByNik.get(nik) : undefined) || idByNameDesa.get(ndKey) || '';
          if (matchedId) {
            backfillUpdates.push({
              range: `${quoteSheetName(vt.sheetName)}!${columnIndexToLetter(idColIdx)}${r.rowNumber}`,
              values: [[matchedId]],
            });
            backfilledIds++;
          }
        }
        skippedDuplicates++;
        continue;
      }

      if (!id) {
        id = await generateNextMemberId(snapshot, vName, usedIds);
        if (options.backfillIdsToVillageSheets && idColIdx >= 0 && !isFormulaAt(r.rowNumber)) {
          backfillUpdates.push({
            range: `${quoteSheetName(vt.sheetName)}!${columnIndexToLetter(idColIdx)}${r.rowNumber}`,
            values: [[id]],
          });
          backfilledIds++;
        }
      }
      usedIds.add(id);
      if (nik) {
        usedNiks.add(nik);
        if (!idByNik.has(nik)) idByNik.set(nik, id);
      }
      usedNameDesa.add(ndKey);
      idByNameDesa.set(ndKey, idByNameDesa.has(ndKey) ? null : id);

      const tglLahir = toIsoDate(getField(r.record, 'tanggalLahir'));
      const umur = getField(r.record, 'umur') || calculateAge(tglLahir);
      const rawStatus = getField(r.record, 'statusKeanggotaan').trim();
      const status = rawStatus
        ? normalizeMemberStatus(rawStatus)
        : options.fillMissingStatus !== false
          ? 'Belum Verifikasi'
          : '';

      newAnggotaRecords.push({
        idAnggota: id,
        namaLengkap: nama,
        nik,
        jenisKelamin: normalizeGender(getField(r.record, 'jenisKelamin')),
        tempatLahir: getField(r.record, 'tempatLahir'),
        tanggalLahir: tglLahir,
        umur,
        alamatLengkap: getField(r.record, 'alamatLengkap'),
        rtRw: getField(r.record, 'rtRw'),
        desaKelurahan: vName,
        noTelepon: getField(r.record, 'noTelepon'),
        email: getField(r.record, 'email'),
        jabatan: getField(r.record, 'jabatan'),
        tanggalBergabung: toIsoDate(getField(r.record, 'tanggalBergabung')),
        statusKeanggotaan: status,
        keterangan: getField(r.record, 'keterangan'),
      });
    }
  }

  if (newAnggotaRecords.length > 0) {
    requireIdAnggotaColumn(anggotaTable);
    await writeAlignedRowsSafely(spreadsheetId, accessToken, snapshot, anggotaTable, newAnggotaRecords, {
      throwOnFormulaFields: ['idAnggota'],
    });
  }
  if (backfillUpdates.length > 0) {
    await batchWriteRaw(spreadsheetId, accessToken, backfillUpdates);
  }

  // Migrate DATA DPC CIKUPA -> PENGURUS_DPC
  const dpcTable = parseSheetFromSnapshot(snapshot, CORE_SHEETS.PENGURUS_DPC);
  const legacyDpcTable = parseSheetFromSnapshot(snapshot, CORE_SHEETS.DATA_DPC_CIKUPA);
  const existingDpcKeys = new Set(
    dpcTable.rows.map((r) => (normalizeMemberId(getField(r.record, 'idAnggota')) || getField(r.record, 'namaLengkap').trim().toUpperCase())),
  );
  const newDpcRecords: Array<Partial<Record<SheetFieldName, string>>> = [];

  for (const r of legacyDpcTable.rows) {
    const nama = normalizeText(getField(r.record, 'namaLengkap'));
    if (!nama) continue;
    let id = normalizeMemberId(getField(r.record, 'idAnggota'));
    const key = id || nama.toUpperCase();
    if (existingDpcKeys.has(key)) {
      skippedDuplicates++;
      continue;
    }
    const desa = normalizeVillageName(getField(r.record, 'desaKelurahan')) || 'CIKUPA';
    const nik = normalizeText(getField(r.record, 'nik')).replace(/\D/g, '');
    if (!id) {
      id = (nik ? idByNik.get(nik) : undefined) || idByNameDesa.get(`${nama.toUpperCase()}::${desa}`) || (await generateNextMemberId(snapshot, desa, usedIds));
      usedIds.add(id);
    }
    existingDpcKeys.add(id);
    const tglLahir = toIsoDate(getField(r.record, 'tanggalLahir'));
    newDpcRecords.push({
      idAnggota: id,
      namaLengkap: nama,
      nik,
      jenisKelamin: normalizeGender(getField(r.record, 'jenisKelamin')),
      tempatLahir: getField(r.record, 'tempatLahir'),
      tanggalLahir: tglLahir,
      umur: getField(r.record, 'umur') || calculateAge(tglLahir),
      jabatan: getField(r.record, 'jabatan'),
      desaKelurahan: desa,
      noTelepon: getField(r.record, 'noTelepon'),
      email: getField(r.record, 'email'),
      statusPengurus: getField(r.record, 'statusPengurus') || 'Aktif',
      keterangan: getField(r.record, 'keterangan'),
    });
  }

  if (newDpcRecords.length > 0) {
    requireIdAnggotaColumn(dpcTable);
    await writeAlignedRowsSafely(spreadsheetId, accessToken, snapshot, dpcTable, newDpcRecords, {
      throwOnFormulaFields: ['idAnggota'],
    });
  }

  // Record audit log
  await appendActivityLog(
    spreadsheetId,
    accessToken,
    actorUsername,
    'MIGRASI',
    'AUDIT_DATABASE',
    `Migrasi selesai: ${newAnggotaRecords.length} anggota, ${newDpcRecords.length} pengurus DPC, ${populatedDesa} wilayah, ${skippedDuplicates} duplikat dilewati, ${backfilledIds} ID diisikan balik.`,
  );

  invalidateCache(spreadsheetId);
  return {
    migratedAnggota: newAnggotaRecords.length,
    migratedDpc: newDpcRecords.length,
    skippedDuplicates,
    populatedDesa,
    backfilledIds,
  };
}

// Safely fills blank ID Anggota cells in ANGGOTA, 14 village sheets, and pengurus sheets without overwriting
// any existing non-empty value or spreadsheet formula.
export async function syncMissingMemberIds(
  spreadsheetId: string,
  accessToken: string,
  actorUsername: string,
): Promise<{
  filledAnggota: number;
  filledVillage: number;
  filledPengurus: number;
  skippedFormula: number;
  missingHeaderSheets: string[];
}> {
  const snapshot = await loadSnapshot(spreadsheetId, accessToken, true);
  const usedIds = new Set<string>();
  const updates: Array<{ range: string; values: unknown[][] }> = [];
  const missingHeaderSheets: string[] = [];
  let filledAnggota = 0;
  let filledVillage = 0;
  let filledPengurus = 0;
  let skippedFormula = 0;

  const collectUsed = (t: ParsedSheetTable) => {
    for (const r of t.rows) {
      const id = normalizeMemberId(getField(r.record, 'idAnggota'));
      if (id) usedIds.add(id);
    }
  };
  const anggotaTable = parseSheetFromSnapshot(snapshot, CORE_SHEETS.ANGGOTA);
  collectUsed(anggotaTable);
  for (const vName of VILLAGE_SHEET_NAMES) collectUsed(parseSheetFromSnapshot(snapshot, vName));
  collectUsed(parseSheetFromSnapshot(snapshot, CORE_SHEETS.PENGURUS_DPC));
  collectUsed(parseSheetFromSnapshot(snapshot, CORE_SHEETS.PENGURUS_DPRT));
  collectUsed(parseSheetFromSnapshot(snapshot, CORE_SHEETS.DATA_DPC_CIKUPA));

  const idByNik = new Map<string, string>();
  const idByNameDesa = new Map<string, string | null>();
  const idByName = new Map<string, string | null>();

  const registerLookup = (id: string, nik: string, nama: string, desa: string) => {
    if (!id) return;
    if (nik.length === 16 && !idByNik.has(nik)) idByNik.set(nik, id);
    if (nama) {
      const upper = nama.toUpperCase();
      idByName.set(upper, idByName.has(upper) && idByName.get(upper) !== id ? null : id);
      if (desa) {
        const nd = `${upper}::${desa}`;
        idByNameDesa.set(nd, idByNameDesa.has(nd) && idByNameDesa.get(nd) !== id ? null : id);
      }
    }
  };

  // 1. Fill blank IDs in ANGGOTA
  if (anggotaTable.exists && anggotaTable.rows.length > 0) {
    const aIdCol = findColumnIndex(anggotaTable.normalizedHeaders, 'idAnggota');
    if (aIdCol < 0) {
      missingHeaderSheets.push(anggotaTable.sheetName);
    } else {
      const maxRow = anggotaTable.rows[anggotaTable.rows.length - 1].rowNumber;
      const formulas = await getColumnFormulas(spreadsheetId, accessToken, anggotaTable.sheetName, aIdCol, anggotaTable.headerRow + 1, maxRow);
      for (const r of anggotaTable.rows) {
        const nama = normalizeText(getField(r.record, 'namaLengkap'));
        const nik = getField(r.record, 'nik').replace(/\D/g, '');
        const desa = normalizeVillageName(getField(r.record, 'desaKelurahan')) || 'CIKUPA';
        let id = normalizeMemberId(getField(r.record, 'idAnggota'));
        if (!id && nama) {
          if ((formulas[r.rowNumber - (anggotaTable.headerRow + 1)] ?? '').startsWith('=')) {
            skippedFormula++;
            continue;
          }
          id = await generateNextMemberId(snapshot, desa, usedIds);
          usedIds.add(id);
          updates.push({
            range: `${quoteSheetName(anggotaTable.sheetName)}!${columnIndexToLetter(aIdCol)}${r.rowNumber}`,
            values: [[id]],
          });
          filledAnggota++;
        }
        registerLookup(id, nik, nama, desa);
      }
    }
  }

  // 2. Backfill blank IDs in 14 village sheets by matching ANGGOTA (NIK or unique Name+Desa)
  for (const vName of VILLAGE_SHEET_NAMES) {
    const vt = parseSheetFromSnapshot(snapshot, vName);
    if (!vt.exists || vt.rows.length === 0) continue;
    const vIdCol = findColumnIndex(vt.normalizedHeaders, 'idAnggota');
    if (vIdCol < 0) {
      missingHeaderSheets.push(vt.sheetName);
      continue;
    }
    const maxRow = vt.rows[vt.rows.length - 1].rowNumber;
    const formulas = await getColumnFormulas(spreadsheetId, accessToken, vt.sheetName, vIdCol, vt.headerRow + 1, maxRow);
    for (const r of vt.rows) {
      const nama = normalizeText(getField(r.record, 'namaLengkap'));
      if (!nama || normalizeMemberId(getField(r.record, 'idAnggota'))) continue;
      if ((formulas[r.rowNumber - (vt.headerRow + 1)] ?? '').startsWith('=')) {
        skippedFormula++;
        continue;
      }
      const nik = getField(r.record, 'nik').replace(/\D/g, '');
      const matchedId = (nik.length === 16 ? idByNik.get(nik) : undefined) || idByNameDesa.get(`${nama.toUpperCase()}::${vName}`) || '';
      if (matchedId) {
        updates.push({
          range: `${quoteSheetName(vt.sheetName)}!${columnIndexToLetter(vIdCol)}${r.rowNumber}`,
          values: [[matchedId]],
        });
        filledVillage++;
      }
    }
  }

  // 3. Fill blank IDs in PENGURUS_DPC, PENGURUS_DPRT, and DATA DPC CIKUPA
  for (const pSheet of [CORE_SHEETS.PENGURUS_DPC, CORE_SHEETS.PENGURUS_DPRT, CORE_SHEETS.DATA_DPC_CIKUPA]) {
    const pt = parseSheetFromSnapshot(snapshot, pSheet);
    if (!pt.exists || pt.rows.length === 0) continue;
    const pIdCol = findColumnIndex(pt.normalizedHeaders, 'idAnggota');
    if (pIdCol < 0) {
      missingHeaderSheets.push(pt.sheetName);
      continue;
    }
    const maxRow = pt.rows[pt.rows.length - 1].rowNumber;
    const formulas = await getColumnFormulas(spreadsheetId, accessToken, pt.sheetName, pIdCol, pt.headerRow + 1, maxRow);
    for (const r of pt.rows) {
      const nama = normalizeText(getField(r.record, 'namaLengkap'));
      if (!nama || normalizeMemberId(getField(r.record, 'idAnggota'))) continue;
      if ((formulas[r.rowNumber - (pt.headerRow + 1)] ?? '').startsWith('=')) {
        skippedFormula++;
        continue;
      }
      const nik = getField(r.record, 'nik').replace(/\D/g, '');
      const desa = normalizeVillageName(getField(r.record, 'desaKelurahan')) || 'CIKUPA';
      let id =
        (nik.length === 16 ? idByNik.get(nik) : undefined) ||
        idByNameDesa.get(`${nama.toUpperCase()}::${desa}`) ||
        (pSheet !== CORE_SHEETS.PENGURUS_DPRT ? idByName.get(nama.toUpperCase()) : undefined) ||
        '';
      if (!id && pSheet !== CORE_SHEETS.DATA_DPC_CIKUPA) {
        id = await generateNextMemberId(snapshot, desa, usedIds);
        usedIds.add(id);
      }
      if (id) {
        updates.push({
          range: `${quoteSheetName(pt.sheetName)}!${columnIndexToLetter(pIdCol)}${r.rowNumber}`,
          values: [[id]],
        });
        registerLookup(id, nik, nama, desa);
        filledPengurus++;
      }
    }
  }

  if (updates.length > 0) {
    await batchWriteRaw(spreadsheetId, accessToken, updates);
    await appendActivityLog(
      spreadsheetId,
      accessToken,
      actorUsername,
      'SINKRON_ID',
      'AUDIT_DATABASE',
      `Sinkronisasi ID Anggota: ${filledAnggota} di ANGGOTA, ${filledVillage} di sheet wilayah, ${filledPengurus} di sheet pengurus${skippedFormula ? `, ${skippedFormula} dilewati karena rumus` : ''}.`,
    );
    invalidateCache(spreadsheetId);
  }

  return { filledAnggota, filledVillage, filledPengurus, skippedFormula, missingHeaderSheets };
}

export async function appendActivityLog(
  spreadsheetId: string,
  accessToken: string,
  user: string,
  aksi: string,
  sumber: string,
  keterangan: string,
): Promise<void> {
  if (isAppsScriptSpreadsheetId(spreadsheetId)) return;
  try {
    const { actualTitle } = await ensureSheetWithHeaders(
      spreadsheetId,
      accessToken,
      CORE_SHEETS.LOG_AKTIVITAS,
      SHEET_HEADERS[CORE_SHEETS.LOG_AKTIVITAS],
    );
    await appendRowsRaw(spreadsheetId, accessToken, actualTitle, [
      [formatTimestamp(), user, aksi, sumber, keterangan],
    ]);
  } catch (err) {
    console.error('Failed to append activity log:', err);
  }
}

export async function appendSupportingRow(
  spreadsheetId: string,
  accessToken: string,
  snapshot: CachedSnapshot,
  sheetName: string,
  row: string[],
): Promise<void> {
  if (isAppsScriptSpreadsheetId(spreadsheetId)) return;
  // Only append to supporting sheet if it already exists (never create unexpected sheets silently!)
  const found = findSheetExact(snapshot.meta, sheetName);
  if (!found) return;
  try {
    await appendRowsRaw(spreadsheetId, accessToken, found.title, [row]);
  } catch (err) {
    console.error(`Failed to append to ${sheetName}:`, err);
  }
}
