import crypto from 'node:crypto';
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

const sessions = new Map<string, ServerSession>();
const loginAttempts = new Map<string, LoginAttemptState>();

// Periodic cleanup of expired sessions & stale rate-limit records
setInterval(() => {
  const now = Date.now();
  for (const [token, session] of sessions.entries()) {
    if (now - session.lastActiveAt > SESSION_TTL_MS) {
      sessions.delete(token);
    }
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
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const session: ServerSession = {
    token,
    spreadsheetId,
    user: { ...user },
    createdAt: now,
    lastActiveAt: now,
  };
  sessions.set(token, session);
  return session;
}

export function getSession(token: string | undefined, spreadsheetId: string | undefined): ServerSession | null {
  if (!token || !spreadsheetId) return null;
  const session = sessions.get(token);
  if (!session) return null;
  const now = Date.now();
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

export function destroySession(token: string | undefined): void {
  if (token) sessions.delete(token);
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
    return parsed.hostname === 'script.google.com';
  } catch {
    return false;
  }
}

export function sanitizeRawCellInput(value: unknown): string {
  // Using Google Sheets valueInputOption=RAW stores strings literally without evaluating formulas.
  // Also strip ASCII control chars (except newline/tab) to keep sheet cells clean.
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
}
