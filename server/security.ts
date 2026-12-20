import crypto from 'node:crypto';
import { normalizeRole } from '../src/shared/schema.ts';
import type { SafeUser } from '../src/shared/schema.ts';

const SCRYPT_KEYLEN = 64;
const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes

export interface ServerSession {
  token: string;
  spreadsheetId: string;
  user: SafeUser;
  createdAt: number;
  lastActiveAt: number;
}

interface LoginAttemptState {
  count: number;
  lockedUntil: number;
  lastAttemptAt: number;
}

const TOKEN_PREFIX = 'simo1.';
const MAX_CACHED_SESSIONS = 2000;
const fallbackSessionKey = crypto.randomBytes(32);
let warnedMissingSessionSecret = false;

function getSessionSigningKey(): Buffer {
  const raw = process.env.SESSION_SECRET?.trim();
  if (raw && raw.length >= 16) {
    return crypto.createHash('sha256').update(raw, 'utf8').digest();
  }
  if (!warnedMissingSessionSecret && (process.env.VERCEL || process.env.NODE_ENV === 'production')) {
    warnedMissingSessionSecret = true;
    console.warn(
      '[SIMO PSI] SESSION_SECRET belum disetel (minimal 16 karakter acak). Pada Vercel/serverless, sesi login akan otomatis logout saat request berpindah instance atau cold start.',
    );
  }
  return fallbackSessionKey;
}

interface SignedSessionPayload {
  v: 1;
  jti: string;
  sid: string;
  iat: number;
  exp: number;
  u: SafeUser;
}

const sessions = new Map<string, ServerSession>();
const revokedTokens = new Map<string, number>();
const revokedUsers = new Map<string, number>();
const loginAttempts = new Map<string, LoginAttemptState>();

function userRevocationKey(spreadsheetId: string, username: string): string {
  return `${spreadsheetId}::${username.trim().toLowerCase()}`;
}

function signSessionPayload(payload: SignedSessionPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signingInput = `${TOKEN_PREFIX}${encoded}`;
  const sig = crypto.createHmac('sha256', getSessionSigningKey()).update(signingInput, 'utf8').digest('base64url');
  return `${signingInput}.${sig}`;
}

function verifySignedSessionToken(token: string, expectedSpreadsheetId: string): SignedSessionPayload | null {
  if (!token.startsWith(TOKEN_PREFIX) || token.length > 4096) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, encoded, sigB64] = parts;
  if (!encoded || !sigB64) return null;

  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return null;
  }
  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(`${TOKEN_PREFIX}${encoded}`, 'utf8')
    .digest();
  if (providedSig.length !== expectedSig.length || !crypto.timingSafeEqual(providedSig, expectedSig)) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const p = parsed as Partial<SignedSessionPayload>;
  const now = Date.now();
  if (
    p.v !== 1 ||
    typeof p.jti !== 'string' ||
    p.jti.length < 8 ||
    p.sid !== expectedSpreadsheetId ||
    typeof p.iat !== 'number' ||
    typeof p.exp !== 'number' ||
    p.exp <= now ||
    p.iat > now + 60_000 ||
    !p.u ||
    typeof p.u !== 'object'
  ) {
    return null;
  }

  const u = p.u as Partial<SafeUser>;
  if (typeof u.username !== 'string' || !u.username.trim()) return null;
  if (typeof u.statusAkun === 'string' && u.statusAkun.trim().toLowerCase() !== 'aktif') return null;
  if (revokedTokens.has(p.jti)) return null;
  const revokedAt = revokedUsers.get(userRevocationKey(p.sid, u.username));
  if (revokedAt !== undefined && p.iat < revokedAt) return null;

  return {
    v: 1,
    jti: p.jti,
    sid: p.sid,
    iat: p.iat,
    exp: p.exp,
    u: {
      idUser: String(u.idUser ?? ''),
      namaLengkap: String(u.namaLengkap ?? u.username),
      username: u.username,
      role: normalizeRole(String(u.role ?? '')),
      tingkatAkses: String(u.tingkatAkses ?? 'DPC'),
      wilayahAkses: String(u.wilayahAkses ?? 'SEMUA'),
      statusAkun: String(u.statusAkun ?? 'Aktif'),
      terakhirLogin: String(u.terakhirLogin ?? ''),
      dibuatPada: String(u.dibuatPada ?? ''),
      email: typeof u.email === 'string' ? u.email.trim().toLowerCase() : '',
    },
  };
}

function extractJtiAndExp(token: string): { jti: string; exp: number } | null {
  if (!token.startsWith(TOKEN_PREFIX)) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const parsed = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as { jti?: unknown; exp?: unknown };
    if (typeof parsed.jti === 'string' && typeof parsed.exp === 'number') {
      return { jti: parsed.jti, exp: parsed.exp };
    }
  } catch {
    // ignore malformed token
  }
  return null;
}

function cacheSession(session: ServerSession): void {
  if (sessions.size >= MAX_CACHED_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (oldestKey !== undefined) sessions.delete(oldestKey);
  }
  sessions.set(session.token, session);
}

// Periodic cleanup of expired sessions, revocations, & stale rate-limit records
setInterval(() => {
  const now = Date.now();
  for (const [token, session] of sessions.entries()) {
    if (now - session.lastActiveAt > SESSION_TTL_MS) {
      sessions.delete(token);
    }
  }
  for (const [jti, exp] of revokedTokens.entries()) {
    if (exp <= now) revokedTokens.delete(jti);
  }
  for (const [key, revokedAt] of revokedUsers.entries()) {
    if (now - revokedAt > SESSION_TTL_MS * 2) revokedUsers.delete(key);
  }
  for (const [key, state] of loginAttempts.entries()) {
    if (now - state.lastAttemptAt > LOCKOUT_MS * 2 && state.lockedUntil < now) {
      loginAttempts.delete(key);
    }
  }
}, 5 * 60 * 1000).unref();

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, SCRYPT_KEYLEN, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

export function isRecognizedPasswordHash(storedHash: string): boolean {
  const raw = String(storedHash ?? '').trim();
  if (raw.startsWith('scrypt$')) {
    const parts = raw.split('$');
    return parts.length === 3 && Boolean(parts[1]) && parts[2].length >= 32 && parts[2].length % 2 === 0 && /^[0-9a-f]+$/i.test(parts[2]);
  }
  if (raw.startsWith('gas_sha256$')) {
    const parts = raw.split('$');
    if (parts.length !== 4) return false;
    const iterations = Number(parts[2]);
    return (
      Boolean(parts[1]) &&
      Number.isInteger(iterations) &&
      iterations >= 1000 &&
      iterations <= 200000 &&
      parts[3].length >= 32 &&
      parts[3].length % 2 === 0 &&
      /^[0-9a-f]+$/i.test(parts[3])
    );
  }
  return false;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const raw = String(storedHash ?? '').trim();
  if (!isRecognizedPasswordHash(raw)) return false;

  if (raw.startsWith('scrypt$')) {
    const [, salt, hexHash] = raw.split('$');
    const expected = Buffer.from(hexHash, 'hex');
    if (expected.length < 16 || expected.length > 256) return false;
    const derived = await new Promise<Buffer>((resolve, reject) => {
      crypto.scrypt(password, salt, expected.length, (err, key) => {
        if (err) reject(err);
        else resolve(key);
      });
    });
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }

  // Compatibility with Google Apps Script Code.gs sha256 iterated hash format: gas_sha256$<salt>$<iterations>$<hex>
  const [, salt, iterStr, hexHash] = raw.split('$');
  const iterations = Number(iterStr);
  let digest = `${salt}:${password}`;
  for (let i = 0; i < iterations; i++) {
    digest = crypto.createHash('sha256').update(digest).digest('hex');
  }
  const a = Buffer.from(digest, 'hex');
  const b = Buffer.from(hexHash, 'hex');
  if (a.length < 16 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function createSession(spreadsheetId: string, user: SafeUser): ServerSession {
  const now = Date.now();
  const safeUser: SafeUser = {
    idUser: user.idUser,
    namaLengkap: user.namaLengkap,
    username: user.username,
    role: normalizeRole(user.role),
    tingkatAkses: user.tingkatAkses,
    wilayahAkses: user.wilayahAkses,
    statusAkun: user.statusAkun,
    terakhirLogin: user.terakhirLogin,
    dibuatPada: user.dibuatPada,
    email: typeof user.email === 'string' ? user.email.trim().toLowerCase() : '',
  };
  const token = signSessionPayload({
    v: 1,
    jti: crypto.randomBytes(16).toString('base64url'),
    sid: spreadsheetId,
    iat: now,
    exp: now + SESSION_TTL_MS,
    u: safeUser,
  });
  const session: ServerSession = {
    token,
    spreadsheetId,
    user: safeUser,
    createdAt: now,
    lastActiveAt: now,
  };
  cacheSession(session);
  return session;
}

export function getSession(token: string | undefined, spreadsheetId: string | undefined): ServerSession | null {
  if (!token || !spreadsheetId) return null;
  const now = Date.now();
  const session = sessions.get(token);
  if (session) {
    if (now - session.lastActiveAt > SESSION_TTL_MS) {
      sessions.delete(token);
      return null;
    }
    if (session.spreadsheetId !== spreadsheetId) {
      return null;
    }
    session.lastActiveAt = now;
    return session;
  }

  const verified = verifySignedSessionToken(token, spreadsheetId);
  if (!verified) return null;
  const rehydrated: ServerSession = {
    token,
    spreadsheetId: verified.sid,
    user: verified.u,
    createdAt: verified.iat,
    lastActiveAt: now,
  };
  cacheSession(rehydrated);
  return rehydrated;
}

export function destroySession(token: string | undefined): void {
  if (!token) return;
  sessions.delete(token);
  const meta = extractJtiAndExp(token);
  if (meta) {
    if (revokedTokens.size >= MAX_CACHED_SESSIONS * 2) {
      const oldest = revokedTokens.keys().next().value;
      if (oldest !== undefined) revokedTokens.delete(oldest);
    }
    revokedTokens.set(meta.jti, Math.max(meta.exp, Date.now() + 60_000));
  }
}

export function destroyUserSessions(spreadsheetId: string, username: string, exceptToken?: string): void {
  const lower = username.toLowerCase();
  for (const [token, session] of sessions.entries()) {
    if (
      session.spreadsheetId === spreadsheetId &&
      session.user.username.toLowerCase() === lower &&
      token !== exceptToken
    ) {
      sessions.delete(token);
    }
  }
  revokedUsers.set(userRevocationKey(spreadsheetId, username), Date.now());
}

export function updateSessionUser(spreadsheetId: string, user: SafeUser): void {
  const lower = user.username.toLowerCase();
  for (const session of sessions.values()) {
    if (session.spreadsheetId === spreadsheetId && session.user.username.toLowerCase() === lower) {
      session.user = { ...user };
    }
  }
}

function attemptKey(ip: string, username: string): string {
  return `${ip.trim()}::${username.trim().toLowerCase()}`;
}

export function checkLoginLockout(ip: string, username: string): { locked: boolean; remainingSeconds: number } {
  const state = loginAttempts.get(attemptKey(ip, username));
  if (!state) return { locked: false, remainingSeconds: 0 };
  const now = Date.now();
  if (state.lockedUntil > now) {
    return { locked: true, remainingSeconds: Math.ceil((state.lockedUntil - now) / 1000) };
  }
  return { locked: false, remainingSeconds: 0 };
}

export function recordFailedLogin(ip: string, username: string): { locked: boolean; attemptsLeft: number; remainingSeconds: number } {
  const key = attemptKey(ip, username);
  const now = Date.now();
  const prev = loginAttempts.get(key);
  const count = prev && prev.lockedUntil <= now && now - prev.lastAttemptAt <= LOCKOUT_MS ? prev.count + 1 : 1;
  const locked = count >= MAX_LOGIN_ATTEMPTS;
  loginAttempts.set(key, {
    count,
    lockedUntil: locked ? now + LOCKOUT_MS : 0,
    lastAttemptAt: now,
  });
  return {
    locked,
    attemptsLeft: Math.max(0, MAX_LOGIN_ATTEMPTS - count),
    remainingSeconds: locked ? Math.ceil(LOCKOUT_MS / 1000) : 0,
  };
}

export function clearFailedLogins(ip: string, username: string): void {
  loginAttempts.delete(attemptKey(ip, username));
}

export function computeRowVersion(values: unknown[]): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(values.map((v) => String(v ?? '').trim())))
    .digest('hex')
    .slice(0, 16);
}

export function generateUniqueId(prefix: string): string {
  const stamp = Date.now().toString(36).toUpperCase();
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${stamp}-${rand}`;
}

export function isValidAppsScriptUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.hostname !== 'script.google.com') return false;
    return (
      parsed.pathname.startsWith('/macros/s/') &&
      parsed.pathname.endsWith('/exec') &&
      parsed.pathname.length > '/macros/s//exec'.length
    );
  } catch {
    return false;
  }
}

export function isAllowedAppsScriptRedirectUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    return parsed.hostname === 'script.google.com' || parsed.hostname === 'script.googleusercontent.com';
  } catch {
    return false;
  }
}

export function sanitizeRawCellInput(value: unknown): string {
  // Using Google Sheets valueInputOption=RAW stores strings literally without evaluating formulas.
  // Also strip ASCII control chars (except newline/tab) to keep sheet cells clean.
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
}
