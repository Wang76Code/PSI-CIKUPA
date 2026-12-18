import { APPS_SCRIPT_SPREADSHEET_ID, TARGET_SPREADSHEET_TITLE } from '../src/shared/schema.ts';
import { isAllowedAppsScriptRedirectUrl, isValidAppsScriptUrl } from './security.ts';

const MAX_REDIRECTS = 3;
const MAX_PAYLOAD_BYTES = 15 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 20_000;
const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface AppsScriptSnapshotPayload {
  fetchedAt: number;
  meta: {
    spreadsheetId: string;
    title: string;
    sheets: Array<{
      sheetId: number;
      title: string;
      rowCount: number;
      columnCount: number;
    }>;
  };
  valuesBySheet: Map<string, string[][]>;
}

export class AppsScriptFetchError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function getConfiguredAppsScriptUrl(): string | null {
  const raw = process.env.APPS_SCRIPT_URL?.trim() ?? '';
  return isValidAppsScriptUrl(raw) ? raw : null;
}

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function parseAppsScriptJsonToSnapshot(payload: unknown, fetchedAt = Date.now()): AppsScriptSnapshotPayload {
  if (!isPlainRecord(payload) || payload.ok === false) {
    throw new AppsScriptFetchError(
      'Respons Google Apps Script tidak valid atau mengembalikan status gagal.',
      502,
      'APPS_SCRIPT_INVALID_RESPONSE',
    );
  }

  const rawData = isPlainRecord(payload.data) ? payload.data : null;
  if (!rawData) {
    throw new AppsScriptFetchError(
      'Format JSON Google Apps Script tidak sesuai (properti data tidak ditemukan).',
      502,
      'APPS_SCRIPT_INVALID_RESPONSE',
    );
  }

  const valuesBySheet = new Map<string, string[][]>();
  const sheets: AppsScriptSnapshotPayload['meta']['sheets'] = [];

  for (const sheetName of Object.keys(rawData)) {
    if (!Object.prototype.hasOwnProperty.call(rawData, sheetName)) continue;
    if (!sheetName || sheetName.length > 100 || BLOCKED_KEYS.has(sheetName) || sheetName.startsWith('__')) continue;
    const rawRows = rawData[sheetName];
    if (!Array.isArray(rawRows)) continue;

    let matrix: string[][] = [];
    if (rawRows.length > 0 && Array.isArray(rawRows[0])) {
      matrix = rawRows
        .filter((row): row is unknown[] => Array.isArray(row))
        .map((row) => row.map(formatCellValue));
    } else if (rawRows.length > 0) {
      const headers: string[] = [];
      const headerSet = new Set<string>();
      for (const item of rawRows) {
        if (!isPlainRecord(item)) continue;
        for (const col of Object.keys(item)) {
          if (!Object.prototype.hasOwnProperty.call(item, col)) continue;
          if (!col || BLOCKED_KEYS.has(col) || col.startsWith('__')) continue;
          if (!headerSet.has(col)) {
            headerSet.add(col);
            headers.push(col);
          }
        }
      }
      if (headers.length > 0) {
        matrix.push(headers);
        for (const item of rawRows) {
          if (!isPlainRecord(item)) continue;
          matrix.push(
            headers.map((h) => (Object.prototype.hasOwnProperty.call(item, h) ? formatCellValue(item[h]) : '')),
          );
        }
      }
    }

    const colCount = matrix.reduce((max, r) => Math.max(max, r.length), 0);
    valuesBySheet.set(sheetName, matrix);
    sheets.push({
      sheetId: sheets.length + 1,
      title: sheetName,
      rowCount: matrix.length,
      columnCount: colCount,
    });
  }

  return {
    fetchedAt,
    meta: {
      spreadsheetId: APPS_SCRIPT_SPREADSHEET_ID,
      title: TARGET_SPREADSHEET_TITLE,
      sheets,
    },
    valuesBySheet,
  };
}

export async function fetchAppsScriptSnapshot(): Promise<AppsScriptSnapshotPayload> {
  const initialUrl = getConfiguredAppsScriptUrl();
  if (!initialUrl) {
    throw new AppsScriptFetchError(
      'APPS_SCRIPT_URL belum dikonfigurasi atau tidak valid pada environment server.',
      503,
      'APPS_SCRIPT_NOT_CONFIGURED',
    );
  }

  let currentUrl = initialUrl;
  let res: Response | null = null;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    try {
      res = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { Accept: 'application/json' },
      });
    } catch (err) {
      const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new AppsScriptFetchError(
        isTimeout
          ? 'Koneksi ke Google Apps Script terlalu lama (timeout). Silakan coba lagi.'
          : 'Gagal menghubungi server Google Apps Script.',
        isTimeout ? 504 : 502,
        isTimeout ? 'UPSTREAM_TIMEOUT' : 'APPS_SCRIPT_FETCH_ERROR',
      );
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location || hop === MAX_REDIRECTS) {
        throw new AppsScriptFetchError(
          'Pengalihan respons Google Apps Script tidak valid atau terlalu banyak.',
          502,
          'APPS_SCRIPT_INVALID_REDIRECT',
        );
      }
      let nextUrl: string;
      try {
        nextUrl = new URL(location, currentUrl).toString();
      } catch {
        throw new AppsScriptFetchError(
          'Tujuan pengalihan Google Apps Script tidak valid.',
          502,
          'APPS_SCRIPT_INVALID_REDIRECT',
        );
      }
      try {
        const parsedNext = new URL(nextUrl);
        if (parsedNext.hostname === 'accounts.google.com') {
          throw new AppsScriptFetchError(
            'Web App Google Apps Script memerlukan login Google (akses masih dibatasi). Gunakan koneksi Google Sheets langsung atau periksa pengaturan deployment Web App.',
            502,
            'APPS_SCRIPT_PRIVATE',
          );
        }
      } catch (inner) {
        if (inner instanceof AppsScriptFetchError) throw inner;
      }
      if (!isAllowedAppsScriptRedirectUrl(nextUrl)) {
        throw new AppsScriptFetchError(
          'Tujuan pengalihan Google Apps Script tidak diizinkan.',
          502,
          'APPS_SCRIPT_INVALID_REDIRECT',
        );
      }
      currentUrl = nextUrl;
      continue;
    }

    break;
  }

  if (!res || !res.ok) {
    throw new AppsScriptFetchError(
      `Google Apps Script mengembalikan status HTTP ${res?.status ?? 502}.`,
      502,
      'APPS_SCRIPT_HTTP_ERROR',
    );
  }

  const contentLengthHeader = res.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > MAX_PAYLOAD_BYTES) {
      throw new AppsScriptFetchError(
        'Ukuran data Google Apps Script melebihi batas maksimum server.',
        502,
        'APPS_SCRIPT_TOO_LARGE',
      );
    }
  }

  const text = await res.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_PAYLOAD_BYTES) {
    throw new AppsScriptFetchError(
      'Ukuran data Google Apps Script melebihi batas maksimum server.',
      502,
      'APPS_SCRIPT_TOO_LARGE',
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new AppsScriptFetchError(
      'Google Apps Script tidak mengembalikan JSON yang valid. Pastikan URL deployment berakhir dengan /exec dan berfungsi dengan benar.',
      502,
      'APPS_SCRIPT_INVALID_RESPONSE',
    );
  }

  return parseAppsScriptJsonToSnapshot(parsed, Date.now());
}
