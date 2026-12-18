import { getGoogleAccessToken } from './firebase';

// Strictly in-memory application session token (never persisted to browser storage).
let sessionToken: string | null = null;
let activeSpreadsheetId: string | null = null;
let onAuthError: ((code: 'GOOGLE_UNAUTHORIZED' | 'SESSION_UNAUTHORIZED', message: string) => void) | null = null;

export class ApiError extends Error {
  status: number;
  code: string;
  data: Record<string, unknown>;
  constructor(message: string, status: number, code = 'API_ERROR', data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export function setSessionToken(token: string | null): void {
  sessionToken = token;
}

export function getSessionToken(): string | null {
  return sessionToken;
}

export function setActiveSpreadsheetId(id: string | null): void {
  activeSpreadsheetId = id;
}

export function getActiveSpreadsheetId(): string | null {
  return activeSpreadsheetId;
}

export function setAuthErrorHandler(
  handler: ((code: 'GOOGLE_UNAUTHORIZED' | 'SESSION_UNAUTHORIZED', message: string) => void) | null,
): void {
  onAuthError = handler;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    body?: unknown;
    query?: Record<string, string | number | boolean | undefined | null>;
    overrideGoogleToken?: string;
    skipAuthRedirect?: boolean;
  } = {},
): Promise<T> {
  const { method = 'GET', body, query, overrideGoogleToken, skipAuthRedirect = false } = options;
  let url = `/api${path.startsWith('/') ? path : `/${path}`}`;
  if (query) {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') {
        params.set(k, String(v));
      }
    }
    const qs = params.toString();
    if (qs) url += `?${qs}`;
  }

  const headers: Record<string, string> = {};
  const gToken = overrideGoogleToken ?? getGoogleAccessToken();
  if (gToken) headers['Authorization'] = `Bearer ${gToken}`;
  if (sessionToken) headers['X-Session-Token'] = sessionToken;
  if (activeSpreadsheetId) headers['X-Spreadsheet-Id'] = activeSpreadsheetId;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = { error: text || `HTTP ${res.status}` };
  }

  if (!res.ok) {
    const message = String(parsed.error ?? `Permintaan gagal (${res.status})`);
    const code = String(parsed.code ?? 'API_ERROR');
    if (res.status === 401 && !skipAuthRedirect && onAuthError) {
      if (code === 'GOOGLE_UNAUTHORIZED') {
        onAuthError('GOOGLE_UNAUTHORIZED', message);
      } else if (code === 'SESSION_UNAUTHORIZED') {
        sessionToken = null;
        onAuthError('SESSION_UNAUTHORIZED', message);
      }
    }
    throw new ApiError(message, res.status, code, parsed);
  }

  return parsed as T;
}
