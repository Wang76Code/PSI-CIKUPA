import { Router } from 'express';
import type { NextFunction, Response } from 'express';
import { z } from 'zod';
import {
  CORE_SHEETS,
  SHEET_HEADERS,
  SUPPORTING_SHEETS,
  TARGET_SPREADSHEET_TITLE,
  VILLAGE_SHEET_NAMES,
  buildJabatanOrderMap,
  calculateAge,
  canAccessVillage,
  compareJabatan,
  extractSpreadsheetId,
  formatTimestamp,
  getAppsScriptReadOnlyPermissions,
  getPermissions,
  isAppsScriptSpreadsheetId,
  isEmptyJabatan,
  isTargetSpreadsheetTitle,
  maskNik,
  normalizeGender,
  normalizeMemberId,
  normalizeMemberStatus,
  normalizeVillageName,
  toIsoDate,
  validateMemberId,
} from '../src/shared/schema.ts';
import type { AnggotaRecord, DashboardPayload, PengurusRecord, SafeUser } from '../src/shared/schema.ts';
import {
  SheetsApiError,
  appendActivityLog,
  appendRowsRaw,
  buildAlignedRow,
  columnIndexToLetter,
  createNewDatabaseSpreadsheet,
  deleteSheetRow,
  discoverDatabaseSpreadsheets,
  ensureSheetWithHeaders,
  findColumnIndex,
  findSheetExact,
  generateNextMemberId,
  getField,
  invalidateCache,
  loadSnapshot,
  parseSheetFromSnapshot,
  quoteSheetName,
  requireIdAnggotaColumn,
  updateMappedRowPreservingFormulas,
  withSpreadsheetLock,
  writeAlignedRowsSafely,
  writeRangeRaw,
} from './sheets.ts';
import type { SheetFieldName, SpreadsheetDiscoveryResult } from './sheets.ts';
import {
  checkLoginLockout,
  clearFailedLogins,
  createSession,
  destroySession,
  destroyUserSessions,
  generateUniqueId,
  hashPassword,
  isRecognizedPasswordHash,
  isValidAppsScriptUrl,
  recordFailedLogin,
  timingSafeStringEqual,
  verifyPassword,
} from './security.ts';
import {
  cascadeMemberIdRename,
  computeWilayahStats,
  fetchGoogleTokenEmailResult,
  getClientIp,
  handleError,
  maskAnggotaForUser,
  maskPengurusForUser,
  parseAnggotaList,
  parseJabatanList,
  parseKehadiranList,
  parseLogs,
  parsePengurusList,
  parseRapatList,
  parseRiwayatJabatan,
  parseRiwayatPerubahan,
  parseUsers,
  parseWilayahList,
  recordChangeHistory,
  recordPositionHistory,
  requireAuth,
  requireGoogleToken,
  sortPengurusByJabatan,
  syncMemberToVillageSheet,
} from './helpers.ts';
import type { AuthedRequest } from './helpers.ts';
import { registerAdminRoutes } from './routes-admin.ts';

const cleanUsernameInput = (val: unknown): unknown => {
  if (typeof val !== 'string') return val;
  return val.replace(/[\u200B-\u200D\uFEFF]/g, '').trim().replace(/^@+/, '').trim();
};

const bootstrapSchema = z.object({
  spreadsheetId: z.string().min(10),
  namaLengkap: z.string().trim().min(2, 'Nama lengkap minimal 2 karakter').max(120),
  username: z.preprocess(
    cleanUsernameInput,
    z.string().min(3, 'Username minimal 3 karakter').max(60).regex(/^[a-zA-Z0-9._-]+$/, 'Username hanya huruf, angka, titik, garis bawah, atau strip'),
  ),
  password: z.string().min(8, 'Kata sandi minimal 8 karakter').max(128),
});

const loginSchema = z.object({
  spreadsheetId: z.string().min(10),
  username: z.preprocess(
    cleanUsernameInput,
    z.string().min(1, 'Username atau email wajib diisi'),
  ),
  password: z.string().min(1, 'Kata sandi wajib diisi'),
});

const anggotaInputSchema = z.object({
  idAnggota: z.string().trim().max(50).optional(),
  namaLengkap: z.string().trim().min(2, 'Nama lengkap wajib diisi').max(140),
  nik: z.string().trim().max(30).optional().default(''),
  jenisKelamin: z.enum(['Laki-laki', 'Perempuan', '']).optional().default(''),
  tempatLahir: z.string().trim().max(80).optional().default(''),
  tanggalLahir: z.string().trim().max(30).optional().default(''),
  alamatLengkap: z.string().trim().max(300).optional().default(''),
  rtRw: z.string().trim().max(30).optional().default(''),
  desaKelurahan: z.string().trim().min(2, 'Desa / Kelurahan wajib dipilih').max(80),
  noTelepon: z.string().trim().max(40).optional().default(''),
  email: z.string().trim().max(120).optional().default(''),
  jabatan: z.string().trim().max(100).optional().default(''),
  tanggalBergabung: z.string().trim().max(30).optional().default(''),
  statusKeanggotaan: z.string().trim().max(40).optional().default('Belum Verifikasi'),
  keterangan: z.string().trim().max(300).optional().default(''),
  allowDuplicateNik: z.boolean().optional().default(false),
  expectedVersion: z.string().optional(),
});

const pengurusInputSchema = z.object({
  idAnggota: z.string().trim().max(50).optional().default(''),
  namaLengkap: z.string().trim().min(2, 'Nama lengkap wajib diisi').max(140),
  nik: z.string().trim().max(30).optional().default(''),
  jenisKelamin: z.string().trim().max(20).optional().default(''),
  tempatLahir: z.string().trim().max(80).optional().default(''),
  tanggalLahir: z.string().trim().max(30).optional().default(''),
  jabatan: z.string().trim().min(2, 'Jabatan wajib dipilih').max(100),
  desaKelurahan: z.string().trim().max(80).optional().default(''),
  noTelepon: z.string().trim().max(40).optional().default(''),
  email: z.string().trim().max(120).optional().default(''),
  statusPengurus: z.enum(['Aktif', 'Tidak Aktif']).optional().default('Aktif'),
  keterangan: z.string().trim().max(300).optional().default(''),
  expectedVersion: z.string().optional(),
});

export function createApiRouter(): Router {
  const router = Router();

  // Public runtime metadata (no secrets)
  router.get('/config/public', (_req, res) => {
    const hasEnvSuperAdmin = Boolean(process.env.SUPER_ADMIN_USERNAME?.trim() && process.env.SUPER_ADMIN_PASSWORD?.trim());
    const hasAppsScriptUrl = isValidAppsScriptUrl(process.env.APPS_SCRIPT_URL?.trim() ?? '');
    res.json({
      hasDefaultSpreadsheet: Boolean(process.env.DEFAULT_SPREADSHEET_ID?.trim()),
      defaultSpreadsheetId: process.env.DEFAULT_SPREADSHEET_ID?.trim() || '',
      targetSpreadsheetTitle: TARGET_SPREADSHEET_TITLE,
      hasEnvSuperAdmin,
      hasAppsScriptUrl,
      appsScriptReady: hasAppsScriptUrl && hasEnvSuperAdmin,
    });
  });

  async function inspectSpreadsheetSummary(sid: string, accessToken: string) {
    const snapshot = await loadSnapshot(sid, accessToken, true);
    const users = parseUsers(snapshot);
    const hasEnvAdmin = Boolean(process.env.SUPER_ADMIN_USERNAME?.trim() && process.env.SUPER_ADMIN_PASSWORD?.trim());
    const matchedVillageCount = VILLAGE_SHEET_NAMES.filter((v) => findSheetExact(snapshot.meta, v)).length;
    const hasAnggota = Boolean(findSheetExact(snapshot.meta, CORE_SHEETS.ANGGOTA));
    const anggotaCount = parseAnggotaList(snapshot).length;
    return {
      spreadsheetId: snapshot.meta.spreadsheetId,
      title: snapshot.meta.title,
      sheetCount: snapshot.meta.sheets.length,
      matchedVillageCount,
      hasAnggota,
      anggotaCount,
      userCount: users.length,
      needsBootstrap: users.length === 0 && !hasEnvAdmin,
      hasEnvAdmin,
    };
  }

  // List / discover Google Spreadsheets directly from the user's Google Drive (no link pasting required)
  router.get('/spreadsheets/discover', requireGoogleToken, async (req: AuthedRequest, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 80) : '';
      const result = await discoverDatabaseSpreadsheets(req.googleToken!, q);
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  // Automatically connect to configured default, exact target title, last-used, or uniquely matched PSI Cikupa spreadsheet in Drive
  router.post('/spreadsheets/auto-connect', requireGoogleToken, async (req: AuthedRequest, res) => {
    try {
      const defaultId = extractSpreadsheetId(process.env.DEFAULT_SPREADSHEET_ID ?? '');
      const preferredId = extractSpreadsheetId(String(req.body?.preferredSpreadsheetId ?? ''));
      const manualPin = req.body?.manualPin === true;

      if (defaultId) {
        try {
          const spreadsheet = await inspectSpreadsheetSummary(defaultId, req.googleToken!);
          res.json({ connected: true, source: 'default', spreadsheet });
          return;
        } catch (err) {
          if (err instanceof SheetsApiError && (err.status === 401 || err.code === 'SHEETS_SCOPE_MISSING')) {
            throw err;
          }
        }
      }

      let savedSummary: Awaited<ReturnType<typeof inspectSpreadsheetSummary>> | null = null;
      if (preferredId && preferredId !== defaultId) {
        try {
          savedSummary = await inspectSpreadsheetSummary(preferredId, req.googleToken!);
          if (manualPin || isTargetSpreadsheetTitle(savedSummary.title)) {
            res.json({ connected: true, source: 'saved', spreadsheet: savedSummary });
            return;
          }
        } catch (err) {
          if (err instanceof SheetsApiError && (err.status === 401 || err.code === 'SHEETS_SCOPE_MISSING')) {
            throw err;
          }
        }
      }

      let discovery: SpreadsheetDiscoveryResult;
      try {
        discovery = await discoverDatabaseSpreadsheets(req.googleToken!);
      } catch (err) {
        if (err instanceof SheetsApiError && (err.status === 401 || err.code === 'SHEETS_SCOPE_MISSING')) {
          throw err;
        }
        if (savedSummary) {
          res.json({ connected: true, source: 'saved', spreadsheet: savedSummary });
          return;
        }
        throw err;
      }

      const recommendedCandidate = discovery.recommendedId
        ? discovery.files.find((f) => f.spreadsheetId === discovery.recommendedId)
        : undefined;

      // Upgrade an unpinned saved spreadsheet to the exact target database when discovered; otherwise keep the saved file.
      if (savedSummary && !(discovery.autoConnect && recommendedCandidate?.isExactTarget)) {
        res.json({ connected: true, source: 'saved', spreadsheet: savedSummary });
        return;
      }

      if (discovery.autoConnect && discovery.recommendedId) {
        try {
          const spreadsheet = await inspectSpreadsheetSummary(discovery.recommendedId, req.googleToken!);
          res.json({ connected: true, source: 'discovered', spreadsheet });
          return;
        } catch (err) {
          if (err instanceof SheetsApiError && (err.status === 401 || err.code === 'SHEETS_SCOPE_MISSING')) {
            throw err;
          }
          if (savedSummary) {
            res.json({ connected: true, source: 'saved', spreadsheet: savedSummary });
            return;
          }
        }
      }

      res.json({ connected: false, discovery });
    } catch (err) {
      handleError(res, err);
    }
  });

  // Inspect & verify a Google Spreadsheet before app login
  router.post('/spreadsheets/inspect', requireGoogleToken, async (req: AuthedRequest, res) => {
    try {
      const sid = extractSpreadsheetId(String(req.body?.spreadsheetId ?? ''));
      if (!sid) {
        res.status(400).json({ error: 'ID Google Spreadsheet tidak valid.' });
        return;
      }
      if (isAppsScriptSpreadsheetId(sid)) {
        res.status(403).json({ error: 'Gunakan tombol Masuk via Google Apps Script untuk koneksi ini.' });
        return;
      }
      const summary = await inspectSpreadsheetSummary(sid, req.googleToken!);
      res.json(summary);
    } catch (err) {
      handleError(res, err);
    }
  });

  // Create a fresh 26-sheet PSI DPC Cikupa database spreadsheet
  router.post('/spreadsheets/create', requireGoogleToken, async (req: AuthedRequest, res) => {
    try {
      const title =
        String(req.body?.title ?? '').trim().slice(0, 160) ||
        TARGET_SPREADSHEET_TITLE;
      const meta = await createNewDatabaseSpreadsheet(req.googleToken!, title);
      const hasEnvAdmin = Boolean(process.env.SUPER_ADMIN_USERNAME?.trim() && process.env.SUPER_ADMIN_PASSWORD?.trim());
      res.status(201).json({
        spreadsheetId: meta.spreadsheetId,
        title: meta.title,
        sheetCount: meta.sheets.length,
        needsBootstrap: !hasEnvAdmin,
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  // One-time atomic Super Admin setup when USERS sheet is empty
  router.post('/auth/bootstrap', requireGoogleToken, async (req: AuthedRequest, res) => {
    try {
      const parsed = bootstrapSchema.parse(req.body);
      const sid = extractSpreadsheetId(parsed.spreadsheetId);
      if (!sid) {
        res.status(400).json({ error: 'ID Spreadsheet tidak valid.' });
        return;
      }
      if (isAppsScriptSpreadsheetId(sid)) {
        res.status(403).json({ error: 'Koneksi Google Apps Script bersifat baca saja dan tidak mendukung pembuatan akun baru.' });
        return;
      }
      if (process.env.SUPER_ADMIN_USERNAME?.trim() && process.env.SUPER_ADMIN_PASSWORD?.trim()) {
        res.status(403).json({ error: 'Akun Super Admin sudah dikonfigurasi melalui pengaturan environment server.' });
        return;
      }

      const result = await withSpreadsheetLock(sid, async () => {
        await ensureSheetWithHeaders(sid, req.googleToken!, CORE_SHEETS.USERS, SHEET_HEADERS[CORE_SHEETS.USERS]);
        const snapshot = await loadSnapshot(sid, req.googleToken!, true);
        const existingUsers = parseUsers(snapshot);
        if (existingUsers.length > 0) {
          return { alreadyExists: true as const };
        }
        const now = formatTimestamp();
        const idUser = 'USR-0001';
        const passwordHash = await hashPassword(parsed.password);
        const usersTable = parseSheetFromSnapshot(snapshot, CORE_SHEETS.USERS);
        const headers = usersTable.headers.length ? usersTable.headers : [...SHEET_HEADERS[CORE_SHEETS.USERS]];
        const row = buildAlignedRow(headers, {
          idUser,
          namaLengkap: parsed.namaLengkap,
          username: parsed.username,
          passwordHash,
          role: 'SUPER ADMIN',
          tingkatAkses: 'DPC',
          wilayahAkses: 'SEMUA',
          statusAkun: 'Aktif',
          terakhirLogin: now,
          dibuatPada: now,
        });
        await appendRowsRaw(sid, req.googleToken!, usersTable.sheetName, [row], usersTable.headerRow);
        await appendActivityLog(sid, req.googleToken!, parsed.username, 'BOOTSTRAP_ADMIN', 'USERS', `Akun Super Admin awal ${parsed.username} dibuat.`);
        invalidateCache(sid);

        const safeUser: SafeUser = {
          idUser,
          namaLengkap: parsed.namaLengkap,
          username: parsed.username,
          role: 'SUPER ADMIN',
          tingkatAkses: 'DPC',
          wilayahAkses: 'SEMUA',
          statusAkun: 'Aktif',
          terakhirLogin: now,
          dibuatPada: now,
        };
        const session = createSession(sid, safeUser);
        return { alreadyExists: false as const, session, user: safeUser };
      });

      if (result.alreadyExists) {
        res.status(409).json({ error: 'Akun administrator sudah terdaftar. Silakan masuk menggunakan username dan kata sandi.' });
        return;
      }

      res.status(201).json({
        sessionToken: result.session.token,
        user: result.user,
        permissions: getPermissions(result.user),
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  // Self-registration (Sign Up) for users who already have Google Sheets access.
  // Strictly assigns least-privilege VIEWER role and binds the verified Google account email.
  router.post('/auth/register', requireGoogleToken, async (req: AuthedRequest, res) => {
    try {
      const parsed = bootstrapSchema.parse(req.body);
      const sid = extractSpreadsheetId(parsed.spreadsheetId);
      if (!sid) {
        res.status(400).json({ error: 'ID Spreadsheet tidak valid.' });
        return;
      }
      if (isAppsScriptSpreadsheetId(sid)) {
        res.status(403).json({ error: 'Koneksi Google Apps Script bersifat baca saja dan tidak mendukung pendaftaran akun baru.' });
        return;
      }

      const emailResult = await fetchGoogleTokenEmailResult(req.googleToken!);
      if (emailResult.status === 'unauthorized') {
        res.status(401).json({
          error: 'Sesi Google Anda berakhir. Silakan masuk ulang dengan Google.',
          code: 'GOOGLE_UNAUTHORIZED',
        });
        return;
      }
      if (emailResult.status === 'unavailable') {
        res.status(503).json({
          error: 'Layanan verifikasi email Google sedang tidak terjangkau. Silakan coba beberapa saat lagi.',
          code: 'EMAIL_VERIFY_UNAVAILABLE',
        });
        return;
      }
      if (emailResult.status !== 'ok') {
        res.status(403).json({
          error: 'Email Google tidak dapat diverifikasi. Silakan masuk ulang dengan Google lalu coba kembali.',
          code: 'EMAIL_UNVERIFIED',
        });
        return;
      }
      const verifiedEmail = emailResult.email;

      const result = await withSpreadsheetLock(sid, async () => {
        const snapshot = await loadSnapshot(sid, req.googleToken!, true);
        const existingUsers = parseUsers(snapshot);
        if (existingUsers.length === 0) {
          throw Object.assign(
            new Error('Akun Super Admin awal belum dibuat pada spreadsheet ini.'),
            { statusCode: 409, code: 'USERS_EMPTY' },
          );
        }
        if (existingUsers.some((u) => u.user.username.toLowerCase() === parsed.username.toLowerCase())) {
          throw Object.assign(
            new Error('Username sudah digunakan. Silakan pilih username lain.'),
            { statusCode: 409 },
          );
        }
        const emailOwner = existingUsers.find(
          (u) => (u.user.email || '').trim().toLowerCase() === verifiedEmail,
        );
        if (emailOwner) {
          throw Object.assign(
            new Error(`Email Google ${verifiedEmail} sudah terdaftar pada akun @${emailOwner.user.username}. Silakan masuk melalui tab Masuk.`),
            { statusCode: 409 },
          );
        }

        const now = formatTimestamp();
        const idUser = generateUniqueId('USR');
        const passwordHash = await hashPassword(parsed.password);
        let usersTable = parseSheetFromSnapshot(snapshot, CORE_SHEETS.USERS);

        try {
          if (usersTable.headers.length > 0 && findColumnIndex(usersTable.normalizedHeaders, 'email') < 0) {
            const nextIdx = usersTable.headers.length;
            const colLetter = columnIndexToLetter(nextIdx);
            const headerLabel = 'Email Disetujui';
            await writeRangeRaw(
              sid,
              req.googleToken!,
              `${quoteSheetName(usersTable.sheetName)}!${colLetter}${usersTable.headerRow}`,
              [[headerLabel]],
            );
            usersTable = {
              ...usersTable,
              headers: [...usersTable.headers, headerLabel],
              normalizedHeaders: [...usersTable.normalizedHeaders, 'EMAILDISETUJUI'],
            };
          }

          const headers = usersTable.headers.length ? usersTable.headers : [...SHEET_HEADERS[CORE_SHEETS.USERS]];
          const row = buildAlignedRow(headers, {
            idUser,
            namaLengkap: parsed.namaLengkap,
            username: parsed.username,
            passwordHash,
            role: 'VIEWER',
            tingkatAkses: 'DPC',
            wilayahAkses: 'SEMUA',
            statusAkun: 'Aktif',
            terakhirLogin: now,
            dibuatPada: now,
            email: verifiedEmail,
          });
          await appendRowsRaw(sid, req.googleToken!, usersTable.sheetName, [row], usersTable.headerRow);
        } catch (err) {
          if (err instanceof SheetsApiError && err.status === 403 && err.code !== 'SHEETS_SCOPE_MISSING') {
            throw Object.assign(
              new Error(
                `Akun Google Anda (${verifiedEmail}) hanya memiliki akses Viewer (baca saja) pada spreadsheet ini sehingga belum bisa menyimpan pendaftaran otomatis. Minta Super Admin membagikan file sebagai Editor atau menambahkan akun Anda di menu Pengguna.`,
              ),
              { statusCode: 403, code: 'SHEET_READ_ONLY' },
            );
          }
          throw err;
        }

        await appendActivityLog(
          sid,
          req.googleToken!,
          parsed.username,
          'REGISTER',
          'USERS',
          `Pendaftaran mandiri akun @${parsed.username} (VIEWER, email: ${verifiedEmail}).`,
        );
        invalidateCache(sid);

        const safeUser: SafeUser = {
          idUser,
          namaLengkap: parsed.namaLengkap,
          username: parsed.username,
          role: 'VIEWER',
          tingkatAkses: 'DPC',
          wilayahAkses: 'SEMUA',
          statusAkun: 'Aktif',
          terakhirLogin: now,
          dibuatPada: now,
          email: verifiedEmail,
        };
        const session = createSession(sid, safeUser);
        return { session, user: safeUser };
      });

      res.status(201).json({
        sessionToken: result.session.token,
        user: result.user,
        permissions: getPermissions(result.user),
      });
    } catch (err) {
      if (err instanceof Error && 'statusCode' in err) {
        const sc = Number((err as Error & { statusCode: number }).statusCode);
        const code = 'code' in err ? String((err as Error & { code?: unknown }).code ?? '') : undefined;
        res.status(sc).json({ error: err.message, ...(code ? { code } : {}) });
        return;
      }
      handleError(res, err);
    }
  });

  function requireGoogleTokenUnlessAppsScript(req: AuthedRequest, res: Response, next: NextFunction): void {
    const rawSid = typeof req.body?.spreadsheetId === 'string' ? req.body.spreadsheetId : '';
    const sid = extractSpreadsheetId(rawSid);
    if (sid && isAppsScriptSpreadsheetId(sid)) {
      next();
      return;
    }
    requireGoogleToken(req, res, next);
  }

  // Username + Password login verified against USERS sheet (or env Super Admin override / Apps Script bridge)
  router.post('/auth/login', requireGoogleTokenUnlessAppsScript, async (req: AuthedRequest, res) => {
    try {
      const parsed = loginSchema.parse(req.body);
      const loginUsername =
        parsed.username.replace(/[\u200B-\u200D\uFEFF]/g, '').trim().replace(/^@+/, '').trim() ||
        parsed.username;
      const sid = extractSpreadsheetId(parsed.spreadsheetId);
      if (!sid) {
        res.status(400).json({ error: 'ID Spreadsheet tidak valid.' });
        return;
      }

      const ip = getClientIp(req);
      const lock = checkLoginLockout(ip, loginUsername);
      if (lock.locked) {
        const mins = Math.ceil(lock.remainingSeconds / 60);
        res.status(429).json({
          error: `Terlalu banyak percobaan login gagal. Coba lagi dalam ${mins} menit.`,
          remainingSeconds: lock.remainingSeconds,
        });
        return;
      }

      const envUser = process.env.SUPER_ADMIN_USERNAME?.trim();
      const envPass = process.env.SUPER_ADMIN_PASSWORD?.trim();

      if (isAppsScriptSpreadsheetId(sid)) {
        if (!isValidAppsScriptUrl(process.env.APPS_SCRIPT_URL?.trim() ?? '')) {
          res.status(503).json({
            error: 'APPS_SCRIPT_URL belum dikonfigurasi pada environment server.',
            code: 'APPS_SCRIPT_NOT_CONFIGURED',
          });
          return;
        }
        if (!envUser || !envPass) {
          res.status(403).json({
            error: 'Atur SUPER_ADMIN_USERNAME dan SUPER_ADMIN_PASSWORD di Environment Variables / Secrets server terlebih dahulu untuk melindungi login Apps Script.',
            code: 'APPS_SCRIPT_AUTH_REQUIRED',
          });
          return;
        }
        if (loginUsername.toLowerCase() !== envUser.toLowerCase() || !timingSafeStringEqual(parsed.password, envPass)) {
          const fail = recordFailedLogin(ip, loginUsername);
          const msg = fail.locked
            ? 'Username atau kata sandi salah. Akun dikunci sementara selama 15 menit.'
            : `Username atau kata sandi salah. Sisa percobaan: ${fail.attemptsLeft}.`;
          res.status(fail.locked ? 429 : 401).json({ error: msg, attemptsLeft: fail.attemptsLeft });
          return;
        }
        const summary = await inspectSpreadsheetSummary(sid, '');
        clearFailedLogins(ip, loginUsername);
        const now = formatTimestamp();
        const safeUser: SafeUser = {
          idUser: 'USR-ENV',
          namaLengkap: 'Super Administrator',
          username: envUser,
          role: 'SUPER ADMIN',
          tingkatAkses: 'DPC',
          wilayahAkses: 'SEMUA',
          statusAkun: 'Aktif',
          terakhirLogin: now,
          dibuatPada: now,
        };
        const session = createSession(sid, safeUser);
        res.json({
          sessionToken: session.token,
          user: safeUser,
          permissions: getAppsScriptReadOnlyPermissions(safeUser),
          spreadsheet: { ...summary, needsBootstrap: false, isAppsScript: true },
        });
        return;
      }

      // Check optional env Super Admin first (always overrides fallback hash)
      if (envUser && envPass && loginUsername.toLowerCase() === envUser.toLowerCase()) {
        if (!timingSafeStringEqual(parsed.password, envPass)) {
          const fail = recordFailedLogin(ip, loginUsername);
          const msg = fail.locked
            ? 'Username atau kata sandi salah. Akun dikunci sementara selama 15 menit.'
            : `Username atau kata sandi salah. Sisa percobaan: ${fail.attemptsLeft}.`;
          res.status(fail.locked ? 429 : 401).json({ error: msg, attemptsLeft: fail.attemptsLeft });
          return;
        }
        // Still verify Google access to spreadsheet
        await loadSnapshot(sid, req.googleToken!, true);
        clearFailedLogins(ip, loginUsername);
        const now = formatTimestamp();
        const safeUser: SafeUser = {
          idUser: 'USR-ENV',
          namaLengkap: 'Super Administrator',
          username: envUser,
          role: 'SUPER ADMIN',
          tingkatAkses: 'DPC',
          wilayahAkses: 'SEMUA',
          statusAkun: 'Aktif',
          terakhirLogin: now,
          dibuatPada: now,
        };
        const session = createSession(sid, safeUser);
        await appendActivityLog(sid, req.googleToken!, envUser, 'LOGIN', 'AUTH', 'Login berhasil (akun environment server).');
        res.json({ sessionToken: session.token, user: safeUser, permissions: getPermissions(safeUser) });
        return;
      }

      const snapshot = await loadSnapshot(sid, req.googleToken!, true);
      const users = parseUsers(snapshot);
      if (users.length === 0) {
        res.status(409).json({
          error: 'Sheet USERS masih kosong. Muat ulang halaman atau klik Ganti Spreadsheet lalu pilih database kembali untuk membuat akun Super Admin awal.',
          code: 'USERS_EMPTY',
        });
        return;
      }
      const loginLower = loginUsername.toLowerCase();
      let found = users.find((u) => u.user.username.toLowerCase() === loginLower);
      if (!found && loginLower.includes('@')) {
        const emailMatches = users.filter((u) => (u.user.email || '').toLowerCase() === loginLower);
        if (emailMatches.length === 1) {
          found = emailMatches[0];
        } else if (emailMatches.length > 1) {
          res.status(409).json({
            error: `Email ${loginLower} terhubung ke lebih dari satu akun (${emailMatches.map((m) => `@${m.user.username}`).join(', ')}). Silakan masuk menggunakan username masing-masing.`,
            code: 'AMBIGUOUS_EMAIL_LOGIN',
          });
          return;
        }
      }

      if (found && !isRecognizedPasswordHash(found.passwordHash)) {
        await appendActivityLog(sid, req.googleToken!, found.user.username, 'LOGIN_GAGAL', 'AUTH', 'Kata sandi akun belum terenkripsi (perlu reset password).');
        const hasAnyValidHash = users.some((u) => isRecognizedPasswordHash(u.passwordHash));
        res.status(401).json({
          error: hasAnyValidHash
            ? `Kata sandi akun @${found.user.username} belum diinisialisasi dengan aman (format hash tidak valid / kosong). Minta Super Admin menekan tombol "Reset Kata Sandi" untuk akun ini pada menu Manajemen Pengguna.`
            : 'Sheet USERS pada spreadsheet ini belum memiliki kata sandi terenkripsi yang valid (misalnya masih baris contoh). Hapus baris contoh di sheet USERS agar Anda dapat membuat akun Super Admin baru, atau pilih spreadsheet yang benar.',
          code: hasAnyValidHash ? 'USER_PASSWORD_UNINITIALIZED' : 'USERS_HASH_UNINITIALIZED',
        });
        return;
      }

      if (!found || !(await verifyPassword(parsed.password, found.passwordHash))) {
        const fail = recordFailedLogin(ip, loginUsername);
        await appendActivityLog(sid, req.googleToken!, loginUsername, 'LOGIN_GAGAL', 'AUTH', 'Percobaan login dengan kredensial tidak valid.');
        const hasAnyValidHash = users.some((u) => isRecognizedPasswordHash(u.passwordHash));
        if (!hasAnyValidHash) {
          res.status(401).json({
            error: 'Sheet USERS pada spreadsheet ini belum memiliki kata sandi terenkripsi yang valid (misalnya masih baris contoh). Hapus baris contoh di sheet USERS agar Anda dapat membuat akun Super Admin baru, atau pilih spreadsheet yang benar.',
            code: 'USERS_HASH_UNINITIALIZED',
            attemptsLeft: fail.attemptsLeft,
          });
          return;
        }
        const msg = fail.locked
          ? 'Username/email atau kata sandi salah. Akun dikunci sementara selama 15 menit.'
          : `Username/email atau kata sandi salah. Sisa percobaan: ${fail.attemptsLeft}.`;
        res.status(fail.locked ? 429 : 401).json({ error: msg, attemptsLeft: fail.attemptsLeft });
        return;
      }

      if (found.user.statusAkun.toLowerCase() !== 'aktif') {
        res.status(403).json({ error: 'Akun Anda sedang dinonaktifkan. Hubungi Super Admin.' });
        return;
      }

      const requiredEmail = (found.user.email || '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim().toLowerCase();
      if (requiredEmail) {
        const emailResult = await fetchGoogleTokenEmailResult(req.googleToken!);
        if (emailResult.status === 'unauthorized') {
          res.status(401).json({
            error: 'Sesi Google Anda berakhir. Silakan masuk ulang dengan Google.',
            code: 'GOOGLE_UNAUTHORIZED',
          });
          return;
        }
        if (emailResult.status === 'unavailable') {
          res.status(503).json({
            error: 'Verifikasi email Google sedang gangguan sementara. Silakan coba lagi sebentar.',
            code: 'EMAIL_VERIFY_UNAVAILABLE',
          });
          return;
        }
        if (emailResult.status !== 'ok') {
          res.status(403).json({
            error: 'Email Google belum dapat diverifikasi. Silakan masuk ulang dengan Google lalu coba lagi.',
            code: 'EMAIL_UNVERIFIED',
          });
          return;
        }
        const googleEmail = emailResult.email;
        if (googleEmail !== requiredEmail) {
          recordFailedLogin(ip, loginUsername);
          await appendActivityLog(
            sid,
            req.googleToken!,
            loginUsername,
            'LOGIN_GAGAL',
            'AUTH',
            `Email Google (${googleEmail}) tidak cocok dengan Email Disetujui.`,
          );
          res.status(403).json({
            error: `Akses ditolak. Akun @${found.user.username} hanya disetujui untuk masuk menggunakan email ${requiredEmail} (email Google saat ini: ${googleEmail}).`,
            code: 'EMAIL_NOT_APPROVED',
          });
          return;
        }
      }

      clearFailedLogins(ip, loginUsername);
      const now = formatTimestamp();
      await withSpreadsheetLock(sid, async () => {
        const usersTable = parseSheetFromSnapshot(snapshot, CORE_SHEETS.USERS);
        try {
          await updateMappedRowPreservingFormulas(sid, req.googleToken!, usersTable, found.rowNumber, {
            terakhirLogin: now,
          });
        } catch (err) {
          // Do not block sign-in for read-only Google Sheets viewers when updating last-login timestamp.
          if (err instanceof SheetsApiError && err.status === 401) throw err;
          console.error('Failed to update terakhirLogin:', err);
        }
        await appendActivityLog(sid, req.googleToken!, found.user.username, 'LOGIN', 'AUTH', `Login berhasil sebagai ${found.user.role}.`);
        invalidateCache(sid);
      });

      const updatedUser: SafeUser = { ...found.user, terakhirLogin: now };
      const session = createSession(sid, updatedUser);
      res.json({
        sessionToken: session.token,
        user: updatedUser,
        permissions: getPermissions(updatedUser),
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/auth/logout', requireAuth, async (req: AuthedRequest, res) => {
    try {
      await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'LOGOUT', 'AUTH', 'Pengguna keluar dari aplikasi.');
      destroySession(req.sessionToken);
      res.json({ ok: true });
    } catch (err) {
      destroySession(req.sessionToken);
      handleError(res, err);
    }
  });

  router.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.currentUser, permissions: req.permissions });
  });

  router.post('/auth/change-password', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const schema = z.object({
        currentPassword: z.string().min(1),
        newPassword: z.string().min(8, 'Kata sandi baru minimal 8 karakter').max(128),
      });
      const body = schema.parse(req.body);
      if (req.currentUser!.idUser === 'USR-ENV') {
        res.status(400).json({ error: 'Kata sandi akun environment harus diubah melalui Settings -> Secrets.' });
        return;
      }
      await withSpreadsheetLock(req.spreadsheetId!, async () => {
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const users = parseUsers(snapshot);
        const found = users.find((u) => u.user.username.toLowerCase() === req.currentUser!.username.toLowerCase());
        if (!found || !(await verifyPassword(body.currentPassword, found.passwordHash))) {
          throw Object.assign(new Error('Kata sandi saat ini tidak sesuai.'), { statusCode: 400 });
        }
        const newHash = await hashPassword(body.newPassword);
        const usersTable = parseSheetFromSnapshot(snapshot, CORE_SHEETS.USERS);
        await updateMappedRowPreservingFormulas(req.spreadsheetId!, req.googleToken!, usersTable, found.rowNumber, {
          passwordHash: newHash,
        });
        await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'GANTI_PASSWORD', 'USERS', 'Pengguna mengubah kata sandi sendiri.');
        destroyUserSessions(req.spreadsheetId!, req.currentUser!.username, req.sessionToken);
        invalidateCache(req.spreadsheetId!);
      });
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof Error && 'statusCode' in err) {
        res.status(Number((err as Error & { statusCode: number }).statusCode)).json({ error: err.message });
        return;
      }
      handleError(res, err);
    }
  });

  // Manual sync
  router.post('/sync', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
      res.json({ syncedAt: formatTimestamp(new Date(snapshot.fetchedAt)), title: snapshot.meta.title });
    } catch (err) {
      handleError(res, err);
    }
  });

  // Dashboard (12 KPIs + 6 charts + desa recap + audit hint)
  router.get('/dashboard', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const force = req.query.refresh === '1';
      const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, force);
      const user = req.currentUser!;
      const perms = req.permissions!;

      const allAnggota = parseAnggotaList(snapshot);
      const scopedAnggota = allAnggota.filter(
        (a) => a.statusKeanggotaan !== 'Arsip' && canAccessVillage(user, a.desaKelurahan),
      );
      const dpc = parsePengurusList(snapshot, 'DPC').filter((d) => d.statusPengurus.toLowerCase() === 'aktif');
      const allDprt = parsePengurusList(snapshot, 'DPRt');
      const scopedDprt = allDprt.filter(
        (d) => d.statusPengurus.toLowerCase() === 'aktif' && canAccessVillage(user, d.desaKelurahan),
      );
      const wilayahList = parseWilayahList(snapshot);
      const rekapDesa = computeWilayahStats(wilayahList, allAnggota, allDprt, user);

      const rapatAll = parseRapatList(snapshot);
      const scopedRapat = rapatAll.filter(
        (r) => perms.isAllRegions || r.desaKelurahan === 'SEMUA' || canAccessVillage(user, r.desaKelurahan),
      );
      const totalKegiatan = scopedRapat.filter((r) =>
        r.jenisRapat.toLowerCase().includes('kegiatan') || r.jenisRapat.toLowerCase().includes('konsolidasi'),
      ).length;
      const totalRapat = scopedRapat.length - totalKegiatan;

      const kehadiranAll = parseKehadiranList(snapshot);
      const scopedKehadiran = kehadiranAll.filter((k) => canAccessVillage(user, k.desaKelurahan));

      const aktif = scopedAnggota.filter((a) => a.statusKeanggotaan === 'Aktif').length;
      const tidakAktif = scopedAnggota.filter((a) => a.statusKeanggotaan === 'Tidak Aktif').length;
      const belumVerif = scopedAnggota.filter((a) => a.statusKeanggotaan === 'Belum Verifikasi').length;
      const laki = scopedAnggota.filter((a) => a.jenisKelamin === 'Laki-laki').length;
      const perempuan = scopedAnggota.filter((a) => a.jenisKelamin === 'Perempuan').length;

      // Monthly growth chart (YYYY-MM)
      const monthCounts = new Map<string, number>();
      for (const a of scopedAnggota) {
        if (/^\d{4}-\d{2}/.test(a.tanggalBergabung)) {
          const ym = a.tanggalBergabung.slice(0, 7);
          monthCounts.set(ym, (monthCounts.get(ym) ?? 0) + 1);
        }
      }
      const sortedMonths = [...monthCounts.keys()].sort().slice(-12);
      let running = scopedAnggota.filter((a) => /^\d{4}-\d{2}/.test(a.tanggalBergabung) && sortedMonths[0] && a.tanggalBergabung.slice(0, 7) < sortedMonths[0]).length;
      const pertumbuhan = sortedMonths.map((bulan) => {
        const tambah = monthCounts.get(bulan) ?? 0;
        running += tambah;
        return { bulan, tambah, kumulatif: running };
      });

      // By jabatan recap (top 10)
      const jabCounts = new Map<string, number>();
      for (const a of scopedAnggota) {
        const j = a.jabatan.trim() || 'Anggota / Kader';
        jabCounts.set(j, (jabCounts.get(j) ?? 0) + 1);
      }
      const jabatanOrderMap = buildJabatanOrderMap(parseJabatanList(snapshot));
      const perJabatan = [...jabCounts.entries()]
        .map(([jabatan, jumlah]) => ({ jabatan, jumlah }))
        .sort((a, b) => b.jumlah - a.jumlah || compareJabatan(a.jabatan, b.jabatan, jabatanOrderMap))
        .slice(0, 10);

      // Quick audit hint for legacy unmigrated rows
      let unmigratedVillageRows = 0;
      let unmigratedDpcRows = 0;
      const anggotaTable = parseSheetFromSnapshot(snapshot, CORE_SHEETS.ANGGOTA);
      const blankStatusCount = anggotaTable.rows.filter((r) => !getField(r.record, 'statusKeanggotaan').trim()).length;
      if (perms.canAuditMigrate) {
        const masterNames = new Set(allAnggota.map((a) => `${a.namaLengkap.toUpperCase()}::${a.desaKelurahan}`));
        const masterIds = new Set(allAnggota.map((a) => a.idAnggota.toUpperCase()));
        for (const vName of VILLAGE_SHEET_NAMES) {
          const vt = parseSheetFromSnapshot(snapshot, vName);
          for (const r of vt.rows) {
            const nama = getField(r.record, 'namaLengkap').trim();
            if (!nama) continue;
            const id = getField(r.record, 'idAnggota').toUpperCase();
            if ((id && masterIds.has(id)) || masterNames.has(`${nama.toUpperCase()}::${vName}`)) continue;
            unmigratedVillageRows++;
          }
        }
        const legacyDpc = parseSheetFromSnapshot(snapshot, CORE_SHEETS.DATA_DPC_CIKUPA);
        const dpcAll = parsePengurusList(snapshot, 'DPC');
        const dpcNames = new Set(dpcAll.map((d) => d.namaLengkap.toUpperCase()));
        for (const r of legacyDpc.rows) {
          const nama = getField(r.record, 'namaLengkap').trim().toUpperCase();
          if (nama && !dpcNames.has(nama)) unmigratedDpcRows++;
        }
      }
      const missingSupportingCount = Object.values(SUPPORTING_SHEETS).filter(
        (s) => !findSheetExact(snapshot.meta, s),
      ).length;

      const recentLogs = perms.canViewLogs ? parseLogs(snapshot).slice(0, 6) : [];

      const payload: DashboardPayload = {
        syncedAt: formatTimestamp(new Date(snapshot.fetchedAt)),
        scopeLabel: perms.isAllRegions ? 'Seluruh Kecamatan Cikupa' : `Wilayah ${perms.allowedVillage}`,
        kpis: {
          totalAnggota: scopedAnggota.length,
          totalPengurusDpc: dpc.length,
          totalPengurusDprt: scopedDprt.length,
          totalDesa: rekapDesa.length,
          anggotaAktif: aktif,
          anggotaTidakAktif: tidakAktif,
          anggotaBelumVerifikasi: belumVerif,
          lakiLaki: laki,
          perempuan,
          totalRapat,
          totalKegiatan,
          totalKehadiran: scopedKehadiran.length,
        },
        charts: {
          perDesa: rekapDesa.map((w) => ({
            desa: w.desaKelurahan,
            kode: w.kodeDesa,
            total: w.totalAnggota ?? 0,
            aktif: w.aktif ?? 0,
            lakiLaki: w.lakiLaki ?? 0,
            perempuan: w.perempuan ?? 0,
          })),
          gender: [
            { name: 'Laki-laki', value: laki },
            { name: 'Perempuan', value: perempuan },
          ],
          status: [
            { name: 'Aktif', value: aktif },
            { name: 'Belum Verifikasi', value: belumVerif },
            { name: 'Tidak Aktif', value: tidakAktif },
          ],
          pengurus: [
            { name: 'Pengurus DPC', value: dpc.length },
            { name: 'Pengurus DPRt', value: scopedDprt.length },
            { name: 'Kader Non-Struktur', value: Math.max(0, scopedAnggota.length - dpc.length - scopedDprt.length) },
          ],
          pertumbuhan,
          perJabatan,
        },
        rekapDesa,
        recentLogs,
        auditHint: {
          unmigratedVillageRows,
          unmigratedDpcRows,
          blankStatusCount,
          missingSupportingCount,
        },
      };

      res.json(payload);
    } catch (err) {
      handleError(res, err);
    }
  });

  // Global search (scoped & NIK-masked)
  router.get('/search', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const q = String(req.query.q ?? '').trim().toLowerCase();
      if (q.length < 2) {
        res.json({ anggota: [], dpc: [], dprt: [], rapat: [], wilayah: [] });
        return;
      }
      const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, false);
      const user = req.currentUser!;
      const perms = req.permissions!;

      const anggota = parseAnggotaList(snapshot)
        .filter((a) => canAccessVillage(user, a.desaKelurahan))
        .filter((a) =>
          [a.idAnggota, a.namaLengkap, perms.canViewFullNik ? a.nik : '', a.noTelepon, a.email, a.desaKelurahan, a.jabatan, a.statusKeanggotaan]
            .some((v) => v.toLowerCase().includes(q)),
        )
        .slice(0, 8)
        .map((a) => maskAnggotaForUser(a, perms));

      const jabatanList = parseJabatanList(snapshot);
      const dpc = sortPengurusByJabatan(
        parsePengurusList(snapshot, 'DPC').filter((p) =>
          [p.idAnggota, p.namaLengkap, p.jabatan, p.desaKelurahan].some((v) => v.toLowerCase().includes(q)),
        ),
        jabatanList,
        'DPC',
        false,
      )
        .slice(0, 5)
        .map((p) => maskPengurusForUser(p, perms));

      const dprt = sortPengurusByJabatan(
        parsePengurusList(snapshot, 'DPRt')
          .filter((p) => canAccessVillage(user, p.desaKelurahan))
          .filter((p) => [p.idAnggota, p.namaLengkap, p.jabatan, p.desaKelurahan].some((v) => v.toLowerCase().includes(q))),
        jabatanList,
        'DPRt',
        false,
      )
        .slice(0, 5)
        .map((p) => maskPengurusForUser(p, perms));

      const rapat = parseRapatList(snapshot)
        .filter((r) => perms.isAllRegions || r.desaKelurahan === 'SEMUA' || canAccessVillage(user, r.desaKelurahan))
        .filter((r) => [r.judulRapat, r.tempat, r.agenda, r.jenisRapat].some((v) => v.toLowerCase().includes(q)))
        .slice(0, 5);

      const wilayah = parseWilayahList(snapshot)
        .filter((w) => canAccessVillage(user, w.desaKelurahan))
        .filter((w) => w.desaKelurahan.toLowerCase().includes(q) || w.kodeDesa.toLowerCase().includes(q))
        .slice(0, 5);

      res.json({ anggota, dpc, dprt, rapat, wilayah });
    } catch (err) {
      handleError(res, err);
    }
  });

  // Real actionable notifications (no mock items)
  router.get('/notifications', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, false);
      const user = req.currentUser!;
      const perms = req.permissions!;
      const items: Array<{ id: string; title: string; detail: string; target: string; level: 'info' | 'warning' }> = [];

      const anggota = parseAnggotaList(snapshot).filter(
        (a) => a.statusKeanggotaan !== 'Arsip' && canAccessVillage(user, a.desaKelurahan),
      );
      const unverified = anggota.filter((a) => a.statusKeanggotaan === 'Belum Verifikasi').length;
      if (unverified > 0) {
        items.push({
          id: 'unverified-members',
          title: `${unverified} anggota belum diverifikasi`,
          detail: 'Tinjau dan perbarui status keanggotaan pada modul Data Anggota.',
          target: 'anggota',
          level: 'warning',
        });
      }

      if (perms.canAuditMigrate) {
        const missingSupport = Object.values(SUPPORTING_SHEETS).filter((s) => !findSheetExact(snapshot.meta, s));
        if (missingSupport.length > 0) {
          items.push({
            id: 'missing-support-sheets',
            title: `${missingSupport.length} sheet pendukung belum dibuat`,
            detail: `Aktifkan ${missingSupport.join(', ')} di Pengaturan untuk riwayat lengkap.`,
            target: 'pengaturan',
            level: 'info',
          });
        }
        let legacyCount = 0;
        if (anggota.length === 0) {
          for (const v of VILLAGE_SHEET_NAMES) {
            legacyCount += parseSheetFromSnapshot(snapshot, v).rows.length;
          }
          if (legacyCount > 0) {
            items.push({
              id: 'legacy-migration',
              title: `${legacyCount} data di sheet wilayah siap dimigrasi`,
              detail: 'Jalankan migrasi aman ke sheet master ANGGOTA melalui menu Pengaturan.',
              target: 'pengaturan',
              level: 'warning',
            });
          }
        }
      }

      const today = new Date().toISOString().slice(0, 10);
      const in7 = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
      const upcoming = parseRapatList(snapshot).filter(
        (r) =>
          (perms.isAllRegions || r.desaKelurahan === 'SEMUA' || canAccessVillage(user, r.desaKelurahan)) &&
          r.statusRapat === 'Terjadwal' &&
          r.tanggal >= today &&
          r.tanggal <= in7,
      );
      for (const r of upcoming.slice(0, 3)) {
        items.push({
          id: `rapat-${r.idRapat}`,
          title: `Jadwal: ${r.judulRapat}`,
          detail: `${r.tanggal}${r.waktu ? ` pukul ${r.waktu}` : ''}${r.tempat ? ` di ${r.tempat}` : ''}`,
          target: 'rapat',
          level: 'info',
        });
      }

      res.json({ items });
    } catch (err) {
      handleError(res, err);
    }
  });

  // ===================== ANGGOTA CRUD =====================
  router.get('/anggota', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, false);
      const user = req.currentUser!;
      const perms = req.permissions!;

      const q = String(req.query.q ?? '').trim().toLowerCase();
      const desa = normalizeVillageName(req.query.desa ?? '');
      const gender = String(req.query.gender ?? '').trim();
      const status = String(req.query.status ?? '').trim();
      const jabatan = String(req.query.jabatan ?? '').trim().toLowerCase();
      const dateFrom = toIsoDate(req.query.dateFrom ?? '');
      const dateTo = toIsoDate(req.query.dateTo ?? '');
      const includeArchive = req.query.includeArchive === '1' || status === 'Arsip';
      const sortBy = String(req.query.sortBy ?? 'idAnggota');
      const sortDir = req.query.sortDir === 'desc' ? -1 : 1;
      const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
      const pageSize = Math.min(5000, Math.max(5, parseInt(String(req.query.pageSize ?? '20'), 10) || 20));

      let rows = parseAnggotaList(snapshot).filter((a) => canAccessVillage(user, a.desaKelurahan));
      if (!includeArchive) rows = rows.filter((a) => a.statusKeanggotaan !== 'Arsip');
      if (desa) rows = rows.filter((a) => a.desaKelurahan === desa);
      if (gender) rows = rows.filter((a) => a.jenisKelamin === gender);
      if (status) rows = rows.filter((a) => a.statusKeanggotaan.toLowerCase() === status.toLowerCase());
      if (jabatan) rows = rows.filter((a) => a.jabatan.toLowerCase().includes(jabatan));
      if (dateFrom) rows = rows.filter((a) => a.tanggalBergabung && a.tanggalBergabung >= dateFrom);
      if (dateTo) rows = rows.filter((a) => a.tanggalBergabung && a.tanggalBergabung <= dateTo);
      if (q) {
        rows = rows.filter((a) =>
          [a.idAnggota, a.namaLengkap, perms.canViewFullNik ? a.nik : a.nik.slice(-4), a.noTelepon, a.email, a.desaKelurahan, a.jabatan, a.statusKeanggotaan, a.alamatLengkap]
            .some((v) => v.toLowerCase().includes(q)),
        );
      }

      const sortableKeys = new Set([
        'idAnggota', 'namaLengkap', 'jenisKelamin', 'umur', 'desaKelurahan',
        'noTelepon', 'jabatan', 'tanggalBergabung', 'statusKeanggotaan',
      ]);
      const key = (sortableKeys.has(sortBy) ? sortBy : 'idAnggota') as keyof AnggotaRecord;
      const jabatanOrderMap = key === 'jabatan' ? buildJabatanOrderMap(parseJabatanList(snapshot)) : undefined;
      rows.sort((a, b) => {
        if (key === 'umur') {
          return ((parseInt(a.umur, 10) || 0) - (parseInt(b.umur, 10) || 0)) * sortDir;
        }
        if (key === 'jabatan') {
          const emptyA = isEmptyJabatan(a.jabatan);
          const emptyB = isEmptyJabatan(b.jabatan);
          if (emptyA !== emptyB) return emptyA ? 1 : -1;
          return (
            compareJabatan(a.jabatan, b.jabatan, jabatanOrderMap) * sortDir ||
            a.namaLengkap.localeCompare(b.namaLengkap, 'id')
          );
        }
        return String(a[key] ?? '').localeCompare(String(b[key] ?? ''), 'id', { numeric: true }) * sortDir;
      });

      const total = rows.length;
      const start = (page - 1) * pageSize;
      const items = rows.slice(start, start + pageSize).map((a) => maskAnggotaForUser(a, perms));

      res.json({ items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get('/anggota/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const id = String(req.params.id ?? '').trim().toUpperCase();
      const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, false);
      const found = parseAnggotaList(snapshot).find((a) => a.idAnggota.toUpperCase() === id);
      if (!found) {
        res.status(404).json({ error: 'Data anggota tidak ditemukan.' });
        return;
      }
      if (!canAccessVillage(req.currentUser!, found.desaKelurahan)) {
        res.status(403).json({ error: 'Anda tidak memiliki akses ke wilayah anggota ini.' });
        return;
      }
      const riwayatJabatan = parseRiwayatJabatan(snapshot).filter((r) => r.idAnggota.toUpperCase() === id);
      const riwayatPerubahan = parseRiwayatPerubahan(snapshot).filter(
        (r) => r.idData.toUpperCase() === id && r.sumber === 'ANGGOTA',
      );
      res.json({
        item: maskAnggotaForUser(found, req.permissions!),
        riwayatJabatan,
        riwayatPerubahan,
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/anggota', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const perms = req.permissions!;
      if (!perms.canCreateAnggota) {
        res.status(403).json({ error: 'Peran Anda tidak diizinkan menambah data anggota.' });
        return;
      }
      const body = anggotaInputSchema.parse(req.body);
      const desa = normalizeVillageName(body.desaKelurahan);
      if (!canAccessVillage(req.currentUser!, desa)) {
        res.status(403).json({ error: `Anda hanya dapat menambah anggota di wilayah ${perms.allowedVillage}.` });
        return;
      }
      const cleanNik = body.nik.replace(/\D/g, '');
      if (cleanNik && cleanNik.length !== 16) {
        res.status(400).json({ error: 'NIK harus terdiri dari tepat 16 digit angka.' });
        return;
      }
      const manualId = normalizeMemberId(body.idAnggota);
      const idErr = validateMemberId(manualId);
      if (idErr) {
        res.status(400).json({ error: idErr });
        return;
      }

      const created = await withSpreadsheetLock(req.spreadsheetId!, async () => {
        await ensureSheetWithHeaders(req.spreadsheetId!, req.googleToken!, CORE_SHEETS.ANGGOTA, SHEET_HEADERS[CORE_SHEETS.ANGGOTA]);
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.ANGGOTA);
        requireIdAnggotaColumn(table);
        const existing = parseAnggotaList(snapshot);

        if (manualId) {
          const dupId = existing.find((a) => !a.idAnggotaMissing && normalizeMemberId(a.idAnggota) === manualId);
          if (dupId) {
            throw Object.assign(
              new Error(`ID Anggota "${manualId}" sudah digunakan oleh ${dupId.namaLengkap}.`),
              { statusCode: 409, code: 'DUPLICATE_ID_ANGGOTA' },
            );
          }
        }

        if (cleanNik) {
          const dup = existing.find((a) => a.nik === cleanNik && a.statusKeanggotaan !== 'Arsip');
          if (dup && !(body.allowDuplicateNik && perms.canOverrideDuplicateNik)) {
            throw Object.assign(
              new Error(`NIK ${maskNik(cleanNik)} sudah terdaftar atas nama ${dup.namaLengkap} (${dup.idAnggota}).${perms.canOverrideDuplicateNik ? ' Centang persetujuan duplikat jika tetap ingin menyimpan.' : ''}`),
              { statusCode: 409, code: 'DUPLICATE_NIK' },
            );
          }
        }

        const idAnggota = manualId || (await generateNextMemberId(snapshot, desa));
        const tglLahir = toIsoDate(body.tanggalLahir);
        const umur = calculateAge(tglLahir);
        const tglGabung = toIsoDate(body.tanggalBergabung) || formatTimestamp().slice(0, 10);
        const status = normalizeMemberStatus(body.statusKeanggotaan);
        const gender = normalizeGender(body.jenisKelamin);

        const rowFields: Partial<Record<SheetFieldName, string>> = {
          idAnggota,
          namaLengkap: body.namaLengkap,
          nik: cleanNik,
          jenisKelamin: gender,
          tempatLahir: body.tempatLahir,
          tanggalLahir: tglLahir,
          umur,
          alamatLengkap: body.alamatLengkap,
          rtRw: body.rtRw,
          desaKelurahan: desa,
          noTelepon: body.noTelepon,
          email: body.email,
          jabatan: body.jabatan,
          tanggalBergabung: tglGabung,
          statusKeanggotaan: status,
          keterangan: body.keterangan,
        };

        const writeRes = await writeAlignedRowsSafely(
          req.spreadsheetId!,
          req.googleToken!,
          snapshot,
          table,
          [rowFields],
          { throwOnFormulaFields: ['idAnggota'] },
        );
        const record: AnggotaRecord = {
          idAnggota,
          idAnggotaMissing: false,
          rowNumber: writeRes.startRow,
          namaLengkap: body.namaLengkap,
          nik: cleanNik,
          jenisKelamin: gender,
          tempatLahir: body.tempatLahir,
          tanggalLahir: tglLahir,
          umur,
          alamatLengkap: body.alamatLengkap,
          rtRw: body.rtRw,
          desaKelurahan: desa,
          noTelepon: body.noTelepon,
          email: body.email,
          jabatan: body.jabatan,
          tanggalBergabung: tglGabung,
          statusKeanggotaan: status,
          keterangan: body.keterangan,
        };
        const warning = await syncMemberToVillageSheet(req.spreadsheetId!, req.googleToken!, snapshot, record);
        await recordChangeHistory(req.spreadsheetId!, req.googleToken!, snapshot, 'ANGGOTA', idAnggota, 'TAMBAH', null, { ...record, nik: maskNik(cleanNik) }, req.currentUser!.username);
        await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'TAMBAH', 'ANGGOTA', `Menambah anggota ${idAnggota} – ${body.namaLengkap} (${desa}).`);
        invalidateCache(req.spreadsheetId!);
        return { record, warning };
      });

      res.status(201).json({ item: maskAnggotaForUser(created.record, perms), warning: created.warning });
    } catch (err) {
      if (err && typeof err === 'object' && 'statusCode' in err) {
        const e = err as Error & { statusCode: number; code?: string };
        res.status(e.statusCode).json({ error: e.message, code: e.code });
        return;
      }
      handleError(res, err);
    }
  });

  router.put('/anggota/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const perms = req.permissions!;
      if (!perms.canEditAnggota) {
        res.status(403).json({ error: 'Peran Anda tidak diizinkan mengubah data anggota.' });
        return;
      }
      const id = String(req.params.id ?? '').trim().toUpperCase();
      const body = anggotaInputSchema.parse(req.body);
      const desa = normalizeVillageName(body.desaKelurahan);
      if (!canAccessVillage(req.currentUser!, desa)) {
        res.status(403).json({ error: `Anda hanya dapat mengelola anggota wilayah ${perms.allowedVillage}.` });
        return;
      }
      const requestedId = normalizeMemberId(body.idAnggota);
      const idErr = validateMemberId(requestedId);
      if (idErr) {
        res.status(400).json({ error: idErr });
        return;
      }

      const updated = await withSpreadsheetLock(req.spreadsheetId!, async () => {
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.ANGGOTA);
        requireIdAnggotaColumn(table);
        const list = parseAnggotaList(snapshot);
        const existing = list.find((a) => a.idAnggota.toUpperCase() === id);
        if (!existing || !existing.rowNumber) {
          throw Object.assign(new Error('Data anggota tidak ditemukan.'), { statusCode: 404 });
        }
        if (!canAccessVillage(req.currentUser!, existing.desaKelurahan)) {
          throw Object.assign(new Error('Anda tidak berwenang mengubah anggota wilayah lain.'), { statusCode: 403 });
        }
        if (body.expectedVersion && existing.version && body.expectedVersion !== existing.version) {
          throw Object.assign(new Error('Konflik edit: data telah diubah pengguna lain. Muat ulang sebelum menyimpan.'), { statusCode: 409, code: 'VERSION_CONFLICT' });
        }

        const rawRow = table.rows.find((r) => r.rowNumber === existing.rowNumber);
        const hadBlankSheetId = !rawRow || !getField(rawRow.record, 'idAnggota').trim();
        const nextId = requestedId || (hadBlankSheetId ? await generateNextMemberId(snapshot, desa) : existing.idAnggota);
        const idChanged = !hadBlankSheetId && normalizeMemberId(nextId) !== normalizeMemberId(existing.idAnggota);
        const mustWriteId = hadBlankSheetId || idChanged;

        if (mustWriteId) {
          const dupId = list.find(
            (a) => a.rowNumber !== existing.rowNumber && !a.idAnggotaMissing && normalizeMemberId(a.idAnggota) === normalizeMemberId(nextId),
          );
          if (dupId) {
            throw Object.assign(
              new Error(`ID Anggota "${nextId}" sudah digunakan oleh ${dupId.namaLengkap}.`),
              { statusCode: 409, code: 'DUPLICATE_ID_ANGGOTA' },
            );
          }
        }

        // Preserve original NIK if masked placeholder came back from a role without full NIK access
        let finalNik = existing.nik;
        if (perms.canViewFullNik) {
          const clean = body.nik.replace(/\D/g, '');
          if (clean && clean.length !== 16) {
            throw Object.assign(new Error('NIK harus terdiri dari tepat 16 digit angka.'), { statusCode: 400 });
          }
          if (clean && clean !== existing.nik) {
            const dup = list.find((a) => a.nik === clean && a.rowNumber !== existing.rowNumber && a.statusKeanggotaan !== 'Arsip');
            if (dup && !(body.allowDuplicateNik && perms.canOverrideDuplicateNik)) {
              throw Object.assign(new Error(`NIK sudah digunakan oleh ${dup.namaLengkap} (${dup.idAnggota}).`), { statusCode: 409, code: 'DUPLICATE_NIK' });
            }
          }
          finalNik = clean;
        }

        const tglLahir = toIsoDate(body.tanggalLahir);
        const umur = calculateAge(tglLahir);
        const tglGabung = toIsoDate(body.tanggalBergabung);
        const status = normalizeMemberStatus(body.statusKeanggotaan);
        const gender = normalizeGender(body.jenisKelamin);

        await updateMappedRowPreservingFormulas(
          req.spreadsheetId!,
          req.googleToken!,
          table,
          existing.rowNumber,
          {
            idAnggota: nextId,
            namaLengkap: body.namaLengkap,
            nik: finalNik,
            jenisKelamin: gender,
            tempatLahir: body.tempatLahir,
            tanggalLahir: tglLahir,
            umur,
            alamatLengkap: body.alamatLengkap,
            rtRw: body.rtRw,
            desaKelurahan: desa,
            noTelepon: body.noTelepon,
            email: body.email,
            jabatan: body.jabatan,
            tanggalBergabung: tglGabung,
            statusKeanggotaan: status,
            keterangan: body.keterangan,
          },
          { throwOnFormulaFields: mustWriteId ? ['idAnggota'] : undefined },
        );

        const next: AnggotaRecord = {
          ...existing,
          idAnggota: nextId,
          idAnggotaMissing: false,
          namaLengkap: body.namaLengkap,
          nik: finalNik,
          jenisKelamin: gender,
          tempatLahir: body.tempatLahir,
          tanggalLahir: tglLahir,
          umur,
          alamatLengkap: body.alamatLengkap,
          rtRw: body.rtRw,
          desaKelurahan: desa,
          noTelepon: body.noTelepon,
          email: body.email,
          jabatan: body.jabatan,
          tanggalBergabung: tglGabung,
          statusKeanggotaan: status,
          keterangan: body.keterangan,
        };

        if (idChanged) {
          await cascadeMemberIdRename(req.spreadsheetId!, req.googleToken!, snapshot, existing.idAnggota, nextId);
        }
        const warning = await syncMemberToVillageSheet(req.spreadsheetId!, req.googleToken!, snapshot, next, {
          previousDesa: existing.desaKelurahan,
          previousIdAnggota: hadBlankSheetId ? '' : existing.idAnggota,
          previousNik: existing.nik,
          previousNama: existing.namaLengkap,
        });
        await recordChangeHistory(
          req.spreadsheetId!,
          req.googleToken!,
          snapshot,
          'ANGGOTA',
          nextId,
          existing.statusKeanggotaan !== status ? 'PERUBAHAN_STATUS' : 'UBAH',
          { ...existing, nik: maskNik(existing.nik) },
          { ...next, nik: maskNik(next.nik) },
          req.currentUser!.username,
        );
        const idNote = idChanged ? ` (ID ${existing.idAnggota} → ${nextId})` : '';
        await appendActivityLog(
          req.spreadsheetId!,
          req.googleToken!,
          req.currentUser!.username,
          existing.statusKeanggotaan !== status ? 'PERUBAHAN_STATUS' : 'UBAH',
          'ANGGOTA',
          `Memperbarui anggota ${nextId} – ${body.namaLengkap}${idNote}.`,
        );
        invalidateCache(req.spreadsheetId!);
        return { next, warning };
      });

      res.json({ item: maskAnggotaForUser(updated.next, perms), warning: updated.warning });
    } catch (err) {
      if (err && typeof err === 'object' && 'statusCode' in err) {
        const e = err as Error & { statusCode: number; code?: string };
        res.status(e.statusCode).json({ error: e.message, code: e.code });
        return;
      }
      handleError(res, err);
    }
  });

  router.delete('/anggota/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const perms = req.permissions!;
      const permanent = req.query.permanent === 'true';
      if (permanent ? !perms.canPermanentDelete : !perms.canDeleteAnggota) {
        res.status(403).json({ error: 'Anda tidak memiliki izin menghapus data anggota.' });
        return;
      }
      const id = String(req.params.id ?? '').trim().toUpperCase();

      await withSpreadsheetLock(req.spreadsheetId!, async () => {
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const existing = parseAnggotaList(snapshot).find((a) => a.idAnggota.toUpperCase() === id);
        if (!existing || !existing.rowNumber) {
          throw Object.assign(new Error('Data anggota tidak ditemukan.'), { statusCode: 404 });
        }
        if (!canAccessVillage(req.currentUser!, existing.desaKelurahan)) {
          throw Object.assign(new Error('Tidak berwenang menghapus anggota wilayah lain.'), { statusCode: 403 });
        }
        const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.ANGGOTA);
        const safeId = existing.idAnggotaMissing ? '' : existing.idAnggota;
        if (permanent) {
          const meta = findSheetExact(snapshot.meta, table.sheetName)!;
          await deleteSheetRow(req.spreadsheetId!, req.googleToken!, meta.sheetId, existing.rowNumber);
          await syncMemberToVillageSheet(
            req.spreadsheetId!,
            req.googleToken!,
            snapshot,
            { ...existing, idAnggota: safeId },
            { previousIdAnggota: safeId, previousNik: existing.nik, previousNama: existing.namaLengkap, removeFromSheet: true },
          );
          await recordChangeHistory(req.spreadsheetId!, req.googleToken!, snapshot, 'ANGGOTA', existing.idAnggota, 'HAPUS_PERMANEN', { ...existing, nik: maskNik(existing.nik) }, null, req.currentUser!.username);
          await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'HAPUS', 'ANGGOTA', `Menghapus permanen anggota ${existing.idAnggota} – ${existing.namaLengkap}.`);
        } else {
          await updateMappedRowPreservingFormulas(req.spreadsheetId!, req.googleToken!, table, existing.rowNumber, {
            statusKeanggotaan: 'Arsip',
          });
          await syncMemberToVillageSheet(
            req.spreadsheetId!,
            req.googleToken!,
            snapshot,
            { ...existing, idAnggota: safeId, statusKeanggotaan: 'Arsip' },
            { previousIdAnggota: safeId, previousNik: existing.nik, previousNama: existing.namaLengkap },
          );
          await recordChangeHistory(req.spreadsheetId!, req.googleToken!, snapshot, 'ANGGOTA', existing.idAnggota, 'ARSIP', { status: existing.statusKeanggotaan }, { status: 'Arsip' }, req.currentUser!.username);
          await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'ARSIP', 'ANGGOTA', `Mengarsipkan anggota ${existing.idAnggota} – ${existing.namaLengkap}.`);
        }
        invalidateCache(req.spreadsheetId!);
      });

      res.json({ ok: true, archived: !permanent });
    } catch (err) {
      if (err instanceof Error && 'statusCode' in err) {
        res.status(Number((err as Error & { statusCode: number }).statusCode)).json({ error: err.message });
        return;
      }
      handleError(res, err);
    }
  });

  router.post('/anggota/:id/restore', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canDeleteAnggota) {
        res.status(403).json({ error: 'Tidak berwenang memulihkan arsip.' });
        return;
      }
      const id = String(req.params.id ?? '').trim().toUpperCase();
      await withSpreadsheetLock(req.spreadsheetId!, async () => {
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const existing = parseAnggotaList(snapshot).find((a) => a.idAnggota.toUpperCase() === id);
        if (!existing || !existing.rowNumber) {
          throw Object.assign(new Error('Data anggota tidak ditemukan.'), { statusCode: 404 });
        }
        if (!canAccessVillage(req.currentUser!, existing.desaKelurahan)) {
          throw Object.assign(new Error('Tidak berwenang memulihkan anggota wilayah lain.'), { statusCode: 403 });
        }
        const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.ANGGOTA);
        const safeId = existing.idAnggotaMissing ? '' : existing.idAnggota;
        await updateMappedRowPreservingFormulas(req.spreadsheetId!, req.googleToken!, table, existing.rowNumber, {
          statusKeanggotaan: 'Aktif',
        });
        await syncMemberToVillageSheet(
          req.spreadsheetId!,
          req.googleToken!,
          snapshot,
          { ...existing, idAnggota: safeId, statusKeanggotaan: 'Aktif' },
          { previousIdAnggota: safeId, previousNik: existing.nik, previousNama: existing.namaLengkap },
        );
        await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'PULIHKAN', 'ANGGOTA', `Memulihkan anggota ${existing.idAnggota} dari arsip.`);
        invalidateCache(req.spreadsheetId!);
      });
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof Error && 'statusCode' in err) {
        res.status(Number((err as Error & { statusCode: number }).statusCode)).json({ error: err.message });
        return;
      }
      handleError(res, err);
    }
  });

  // Batch import anggota (12-step wizard backend endpoint)
  router.post('/anggota/import', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const perms = req.permissions!;
      if (!perms.canImport) {
        res.status(403).json({ error: 'Anda tidak memiliki izin melakukan import data.' });
        return;
      }
      const schema = z.object({
        rows: z.array(z.record(z.string(), z.unknown())).min(1).max(2000),
        allowDuplicateNik: z.boolean().optional().default(false),
        syncVillageSheets: z.boolean().optional().default(true),
      });
      const body = schema.parse(req.body);

      const summary = await withSpreadsheetLock(req.spreadsheetId!, async () => {
        await ensureSheetWithHeaders(req.spreadsheetId!, req.googleToken!, CORE_SHEETS.ANGGOTA, SHEET_HEADERS[CORE_SHEETS.ANGGOTA]);
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.ANGGOTA);
        requireIdAnggotaColumn(table);
        const existing = parseAnggotaList(snapshot);
        const usedIds = new Set(
          existing.filter((a) => !a.idAnggotaMissing).map((a) => normalizeMemberId(a.idAnggota)).filter(Boolean),
        );
        const usedNiks = new Set(existing.filter((a) => a.statusKeanggotaan !== 'Arsip' && a.nik).map((a) => a.nik));

        const toInsertRecords: Array<Partial<Record<SheetFieldName, string>>> = [];
        const createdRecords: AnggotaRecord[] = [];
        const errors: Array<{ index: number; nama: string; reason: string }> = [];
        const warnings: string[] = [];
        let skipped = 0;

        for (let i = 0; i < body.rows.length; i++) {
          const r = body.rows[i];
          const nama = String(r.namaLengkap ?? '').trim();
          const desa = normalizeVillageName(r.desaKelurahan ?? '');
          if (!nama || !desa) {
            errors.push({ index: i + 1, nama: nama || '(kosong)', reason: 'Nama lengkap dan desa wajib diisi.' });
            continue;
          }
          if (!canAccessVillage(req.currentUser!, desa)) {
            errors.push({ index: i + 1, nama, reason: `Wilayah ${desa} di luar hak akses Anda.` });
            continue;
          }
          const cleanNik = String(r.nik ?? '').replace(/\D/g, '');
          if (cleanNik && cleanNik.length !== 16) {
            errors.push({ index: i + 1, nama, reason: 'NIK harus 16 digit angka.' });
            continue;
          }
          if (cleanNik && usedNiks.has(cleanNik) && !(body.allowDuplicateNik && perms.canOverrideDuplicateNik)) {
            skipped++;
            continue;
          }
          let id = normalizeMemberId(r.idAnggota);
          const idErr = validateMemberId(id);
          if (idErr) {
            errors.push({ index: i + 1, nama, reason: idErr });
            continue;
          }
          if (id && usedIds.has(id)) {
            skipped++;
            continue;
          }
          if (!id) {
            id = await generateNextMemberId(snapshot, desa, usedIds);
          }
          usedIds.add(id);
          if (cleanNik) usedNiks.add(cleanNik);

          const tglLahir = toIsoDate(r.tanggalLahir ?? '');
          const rec: AnggotaRecord = {
            idAnggota: id,
            namaLengkap: nama,
            nik: cleanNik,
            jenisKelamin: normalizeGender(r.jenisKelamin ?? ''),
            tempatLahir: String(r.tempatLahir ?? '').trim(),
            tanggalLahir: tglLahir,
            umur: calculateAge(tglLahir),
            alamatLengkap: String(r.alamatLengkap ?? '').trim(),
            rtRw: String(r.rtRw ?? '').trim(),
            desaKelurahan: desa,
            noTelepon: String(r.noTelepon ?? '').trim(),
            email: String(r.email ?? '').trim(),
            jabatan: String(r.jabatan ?? '').trim(),
            tanggalBergabung: toIsoDate(r.tanggalBergabung ?? '') || formatTimestamp().slice(0, 10),
            statusKeanggotaan: normalizeMemberStatus(r.statusKeanggotaan ?? 'Belum Verifikasi'),
            keterangan: String(r.keterangan ?? '').trim(),
          };
          const recFields: Partial<Record<SheetFieldName, string>> = {
            idAnggota: rec.idAnggota,
            namaLengkap: rec.namaLengkap,
            nik: rec.nik,
            jenisKelamin: rec.jenisKelamin,
            tempatLahir: rec.tempatLahir,
            tanggalLahir: rec.tanggalLahir,
            umur: rec.umur,
            alamatLengkap: rec.alamatLengkap,
            rtRw: rec.rtRw,
            desaKelurahan: rec.desaKelurahan,
            noTelepon: rec.noTelepon,
            email: rec.email,
            jabatan: rec.jabatan,
            tanggalBergabung: rec.tanggalBergabung,
            statusKeanggotaan: rec.statusKeanggotaan,
            keterangan: rec.keterangan,
          };
          createdRecords.push(rec);
          toInsertRecords.push(recFields);
        }

        // Write in aligned chunks of 250 rows
        for (let i = 0; i < toInsertRecords.length; i += 250) {
          await writeAlignedRowsSafely(
            req.spreadsheetId!,
            req.googleToken!,
            snapshot,
            table,
            toInsertRecords.slice(i, i + 250),
            { throwOnFormulaFields: ['idAnggota'] },
          );
        }

        // Batch sync to village sheets if enabled (group by desa)
        if (body.syncVillageSheets && createdRecords.length > 0) {
          const byDesa = new Map<string, AnggotaRecord[]>();
          for (const rec of createdRecords) {
            const arr = byDesa.get(rec.desaKelurahan) ?? [];
            arr.push(rec);
            byDesa.set(rec.desaKelurahan, arr);
          }
          for (const [dName, list] of byDesa.entries()) {
            const vt = parseSheetFromSnapshot(snapshot, dName);
            if (!vt.exists) continue;
            if (vt.headers.length === 0) {
              warnings.push(`Sheet wilayah "${vt.sheetName}" belum memiliki baris header sehingga sinkronisasi dilewati.`);
              continue;
            }
            const hasIdCol = findColumnIndex(vt.normalizedHeaders, 'idAnggota') >= 0;
            if (!hasIdCol) {
              warnings.push(`Sheet wilayah "${vt.sheetName}" tidak memiliki kolom header "ID Anggota".`);
            }
            const vRecords: Array<Partial<Record<SheetFieldName, string>>> = list.map((rec, idx) => ({
              no: String(vt.rows.length + idx + 1),
              idAnggota: rec.idAnggota,
              namaLengkap: rec.namaLengkap,
              nik: rec.nik,
              jenisKelamin: rec.jenisKelamin,
              tempatLahir: rec.tempatLahir,
              tanggalLahir: rec.tanggalLahir,
              umur: rec.umur,
              alamatLengkap: rec.alamatLengkap,
              rtRw: rec.rtRw,
              desaKelurahan: rec.desaKelurahan,
              noTelepon: rec.noTelepon,
              email: rec.email,
              jabatan: rec.jabatan,
              tanggalBergabung: rec.tanggalBergabung,
              statusKeanggotaan: rec.statusKeanggotaan,
              keterangan: rec.keterangan,
            }));
            let skippedIdFormula = false;
            try {
              for (let i = 0; i < vRecords.length; i += 250) {
                const vRes = await writeAlignedRowsSafely(
                  req.spreadsheetId!,
                  req.googleToken!,
                  snapshot,
                  vt,
                  vRecords.slice(i, i + 250),
                );
                if (vRes.skippedFormulaFields.includes('idAnggota')) skippedIdFormula = true;
              }
              if (skippedIdFormula) {
                warnings.push(`Sebagian sel ID Anggota pada sheet wilayah "${vt.sheetName}" berisi rumus sehingga tidak ditimpa.`);
              }
            } catch (syncErr) {
              warnings.push(`Sinkronisasi ke sheet wilayah "${vt.sheetName}" gagal: ${syncErr instanceof Error ? syncErr.message : 'kesalahan jaringan'}.`);
            }
          }
        }

        await appendActivityLog(
          req.spreadsheetId!,
          req.googleToken!,
          req.currentUser!.username,
          'IMPORT',
          'ANGGOTA',
          `Import selesai: ${toInsertRecords.length} disimpan, ${skipped} duplikat dilewati, ${errors.length} gagal.`,
        );
        invalidateCache(req.spreadsheetId!);
        return { imported: toInsertRecords.length, skipped, failed: errors.length, errors, warnings };
      });

      res.json(summary);
    } catch (err) {
      if (err && typeof err === 'object' && 'statusCode' in err) {
        const e = err as Error & { statusCode: number; code?: string };
        res.status(e.statusCode).json({ error: e.message, code: e.code });
        return;
      }
      handleError(res, err);
    }
  });

  // ===================== PENGURUS DPC & DPRt =====================
  router.get('/pengurus/:tingkat', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const tingkat: 'DPC' | 'DPRt' = String(req.params.tingkat).toLowerCase() === 'dprt' ? 'DPRt' : 'DPC';
      const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, false);
      const jabatanList = parseJabatanList(snapshot);
      const filtered = parsePengurusList(snapshot, tingkat).filter(
        (p) => tingkat === 'DPC' || canAccessVillage(req.currentUser!, p.desaKelurahan),
      );
      const items = sortPengurusByJabatan(filtered, jabatanList, tingkat, tingkat === 'DPRt').map((p) =>
        maskPengurusForUser(p, req.permissions!),
      );
      res.json({ items });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/pengurus/:tingkat', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const tingkat: 'DPC' | 'DPRt' = String(req.params.tingkat).toLowerCase() === 'dprt' ? 'DPRt' : 'DPC';
      const perms = req.permissions!;
      if ((tingkat === 'DPC' && !perms.canManageDpc) || (tingkat === 'DPRt' && !perms.canManageDprt)) {
        res.status(403).json({ error: `Anda tidak memiliki izin mengelola pengurus ${tingkat}.` });
        return;
      }
      const body = pengurusInputSchema.parse(req.body);
      const desa = normalizeVillageName(body.desaKelurahan);
      if (tingkat === 'DPRt') {
        if (!desa) {
          res.status(400).json({ error: 'Desa / Kelurahan wajib dipilih untuk pengurus DPRt.' });
          return;
        }
        if (!canAccessVillage(req.currentUser!, desa)) {
          res.status(403).json({ error: `Anda hanya dapat mengelola pengurus DPRt wilayah ${perms.allowedVillage}.` });
          return;
        }
      }

      const manualId = normalizeMemberId(body.idAnggota);
      const idErr = validateMemberId(manualId);
      if (idErr) {
        res.status(400).json({ error: idErr });
        return;
      }

      const sheetName = tingkat === 'DPC' ? CORE_SHEETS.PENGURUS_DPC : CORE_SHEETS.PENGURUS_DPRT;
      const created = await withSpreadsheetLock(req.spreadsheetId!, async () => {
        await ensureSheetWithHeaders(req.spreadsheetId!, req.googleToken!, sheetName, SHEET_HEADERS[sheetName]);
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const table = parseSheetFromSnapshot(snapshot, sheetName);
        requireIdAnggotaColumn(table);
        const anggota = parseAnggotaList(snapshot);
        const linked = manualId
          ? anggota.find((a) => normalizeMemberId(a.idAnggota) === manualId)
          : undefined;
        const idAnggota =
          linked && linked.idAnggotaMissing
            ? await generateNextMemberId(snapshot, desa || linked.desaKelurahan || 'CIKUPA')
            : (linked && !linked.idAnggotaMissing ? linked.idAnggota : '') ||
              manualId ||
              (await generateNextMemberId(snapshot, desa || 'CIKUPA'));
        const nik = linked?.nik || body.nik.replace(/\D/g, '');
        const tglLahir = toIsoDate(body.tanggalLahir || linked?.tanggalLahir || '');
        const umur = calculateAge(tglLahir);

        const rowFields: Partial<Record<SheetFieldName, string>> = {
          idAnggota,
          namaLengkap: body.namaLengkap,
          nik,
          jenisKelamin: normalizeGender(body.jenisKelamin || linked?.jenisKelamin || ''),
          tempatLahir: body.tempatLahir || linked?.tempatLahir || '',
          tanggalLahir: tglLahir,
          umur,
          jabatan: body.jabatan,
          desaKelurahan: desa || linked?.desaKelurahan || '',
          noTelepon: body.noTelepon || linked?.noTelepon || '',
          email: body.email || linked?.email || '',
          statusPengurus: body.statusPengurus,
          keterangan: body.keterangan,
        };
        const writeRes = await writeAlignedRowsSafely(
          req.spreadsheetId!,
          req.googleToken!,
          snapshot,
          table,
          [rowFields],
          { throwOnFormulaFields: ['idAnggota'] },
        );

        // Update linked ANGGOTA.Jabatan (and backfill ID if previously missing) without deleting member record
        if (linked && linked.rowNumber) {
          const aTable = parseSheetFromSnapshot(snapshot, CORE_SHEETS.ANGGOTA);
          await updateMappedRowPreservingFormulas(req.spreadsheetId!, req.googleToken!, aTable, linked.rowNumber, {
            ...(linked.idAnggotaMissing ? { idAnggota } : {}),
            jabatan: `${body.jabatan} (${tingkat})`,
          });
        }

        await recordPositionHistory(req.spreadsheetId!, req.googleToken!, snapshot, {
          idAnggota,
          namaLengkap: body.namaLengkap,
          tingkat,
          desaKelurahan: desa,
          jabatanLama: linked?.jabatan || '—',
          jabatanBaru: body.jabatan,
          status: body.statusPengurus,
          keterangan: 'Penempatan jabatan baru',
          actor: req.currentUser!.username,
        });
        await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'PERUBAHAN_JABATAN', sheetName, `Menetapkan ${body.namaLengkap} (${idAnggota}) sebagai ${body.jabatan}.`);
        invalidateCache(req.spreadsheetId!);

        return {
          idAnggota,
          idAnggotaMissing: false,
          rowNumber: writeRes.startRow,
          namaLengkap: body.namaLengkap,
          nik,
          jenisKelamin: normalizeGender(body.jenisKelamin || linked?.jenisKelamin || ''),
          tempatLahir: body.tempatLahir || linked?.tempatLahir || '',
          tanggalLahir: tglLahir,
          umur,
          jabatan: body.jabatan,
          desaKelurahan: desa || linked?.desaKelurahan || '',
          noTelepon: body.noTelepon || linked?.noTelepon || '',
          email: body.email || linked?.email || '',
          statusPengurus: body.statusPengurus,
          keterangan: body.keterangan,
          tingkat,
        } satisfies PengurusRecord;
      });

      res.status(201).json({ item: maskPengurusForUser(created, perms) });
    } catch (err) {
      if (err && typeof err === 'object' && 'statusCode' in err) {
        const e = err as Error & { statusCode: number; code?: string };
        res.status(e.statusCode).json({ error: e.message, code: e.code });
        return;
      }
      handleError(res, err);
    }
  });

  router.put('/pengurus/:tingkat/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const tingkat: 'DPC' | 'DPRt' = String(req.params.tingkat).toLowerCase() === 'dprt' ? 'DPRt' : 'DPC';
      const perms = req.permissions!;
      if ((tingkat === 'DPC' && !perms.canManageDpc) || (tingkat === 'DPRt' && !perms.canManageDprt)) {
        res.status(403).json({ error: `Anda tidak memiliki izin mengubah pengurus ${tingkat}.` });
        return;
      }
      const id = String(req.params.id ?? '').trim().toUpperCase();
      const body = pengurusInputSchema.parse(req.body);
      const desa = normalizeVillageName(body.desaKelurahan);
      const requestedId = normalizeMemberId(body.idAnggota);
      const idErr = validateMemberId(requestedId);
      if (idErr) {
        res.status(400).json({ error: idErr });
        return;
      }
      const sheetName = tingkat === 'DPC' ? CORE_SHEETS.PENGURUS_DPC : CORE_SHEETS.PENGURUS_DPRT;

      const updated = await withSpreadsheetLock(req.spreadsheetId!, async () => {
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const table = parseSheetFromSnapshot(snapshot, sheetName);
        requireIdAnggotaColumn(table);
        const existing = parsePengurusList(snapshot, tingkat).find((p) => p.idAnggota.toUpperCase() === id);
        if (!existing || !existing.rowNumber) {
          throw Object.assign(new Error('Data pengurus tidak ditemukan.'), { statusCode: 404 });
        }
        if (tingkat === 'DPRt' && !canAccessVillage(req.currentUser!, existing.desaKelurahan)) {
          throw Object.assign(new Error('Tidak berwenang mengubah pengurus wilayah lain.'), { statusCode: 403 });
        }
        if (tingkat === 'DPRt' && desa && !canAccessVillage(req.currentUser!, desa)) {
          throw Object.assign(new Error('Tidak berwenang memindahkan pengurus ke wilayah lain.'), { statusCode: 403 });
        }
        if (body.expectedVersion && existing.version && body.expectedVersion !== existing.version) {
          throw Object.assign(new Error('Konflik edit: data pengurus telah berubah. Muat ulang terlebih dahulu.'), { statusCode: 409, code: 'VERSION_CONFLICT' });
        }

        const rawRow = table.rows.find((r) => r.rowNumber === existing.rowNumber);
        const hadBlankSheetId = !rawRow || !getField(rawRow.record, 'idAnggota').trim();
        const nextId = requestedId || (hadBlankSheetId ? await generateNextMemberId(snapshot, desa || existing.desaKelurahan || 'CIKUPA') : existing.idAnggota);
        const mustWriteId = hadBlankSheetId || normalizeMemberId(nextId) !== normalizeMemberId(existing.idAnggota);

        const finalNik = perms.canViewFullNik ? body.nik.replace(/\D/g, '') : existing.nik;
        const tglLahir = toIsoDate(body.tanggalLahir);
        const umur = calculateAge(tglLahir);
        await updateMappedRowPreservingFormulas(
          req.spreadsheetId!,
          req.googleToken!,
          table,
          existing.rowNumber,
          {
            idAnggota: nextId,
            namaLengkap: body.namaLengkap,
            nik: finalNik,
            jenisKelamin: normalizeGender(body.jenisKelamin),
            tempatLahir: body.tempatLahir,
            tanggalLahir: tglLahir,
            umur,
            jabatan: body.jabatan,
            desaKelurahan: desa || existing.desaKelurahan,
            noTelepon: body.noTelepon,
            email: body.email,
            statusPengurus: body.statusPengurus,
            keterangan: body.keterangan,
          },
          { throwOnFormulaFields: mustWriteId ? ['idAnggota'] : undefined },
        );

        if (existing.jabatan !== body.jabatan || existing.statusPengurus !== body.statusPengurus) {
          await recordPositionHistory(req.spreadsheetId!, req.googleToken!, snapshot, {
            idAnggota: nextId,
            namaLengkap: body.namaLengkap,
            tingkat,
            desaKelurahan: desa || existing.desaKelurahan,
            jabatanLama: existing.jabatan,
            jabatanBaru: body.jabatan,
            status: body.statusPengurus,
            keterangan: body.keterangan || 'Penggantian / pembaruan jabatan',
            actor: req.currentUser!.username,
          });
        }
        await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'PERUBAHAN_JABATAN', sheetName, `Memperbarui pengurus ${body.namaLengkap} (${nextId}) – ${body.jabatan} [${body.statusPengurus}].`);
        invalidateCache(req.spreadsheetId!);
        return {
          ...existing,
          ...body,
          idAnggota: nextId,
          idAnggotaMissing: false,
          nik: finalNik,
          tanggalLahir: tglLahir,
          umur,
          desaKelurahan: desa || existing.desaKelurahan,
        };
      });

      res.json({ item: maskPengurusForUser(updated, perms) });
    } catch (err) {
      if (err && typeof err === 'object' && 'statusCode' in err) {
        const e = err as Error & { statusCode: number; code?: string };
        res.status(e.statusCode).json({ error: e.message, code: e.code });
        return;
      }
      handleError(res, err);
    }
  });

  router.delete('/pengurus/:tingkat/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const tingkat: 'DPC' | 'DPRt' = String(req.params.tingkat).toLowerCase() === 'dprt' ? 'DPRt' : 'DPC';
      const perms = req.permissions!;
      if ((tingkat === 'DPC' && !perms.canManageDpc) || (tingkat === 'DPRt' && !perms.canManageDprt)) {
        res.status(403).json({ error: `Tidak berwenang menghapus pengurus ${tingkat}.` });
        return;
      }
      const id = String(req.params.id ?? '').trim().toUpperCase();
      const sheetName = tingkat === 'DPC' ? CORE_SHEETS.PENGURUS_DPC : CORE_SHEETS.PENGURUS_DPRT;

      await withSpreadsheetLock(req.spreadsheetId!, async () => {
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const existing = parsePengurusList(snapshot, tingkat).find((p) => p.idAnggota.toUpperCase() === id);
        if (!existing || !existing.rowNumber) {
          throw Object.assign(new Error('Data pengurus tidak ditemukan.'), { statusCode: 404 });
        }
        if (tingkat === 'DPRt' && !canAccessVillage(req.currentUser!, existing.desaKelurahan)) {
          throw Object.assign(new Error('Tidak berwenang menghapus pengurus wilayah lain.'), { statusCode: 403 });
        }
        const meta = findSheetExact(snapshot.meta, sheetName)!;
        await deleteSheetRow(req.spreadsheetId!, req.googleToken!, meta.sheetId, existing.rowNumber);
        // Never delete ANGGOTA record! Record position end in history.
        await recordPositionHistory(req.spreadsheetId!, req.googleToken!, snapshot, {
          idAnggota: existing.idAnggota,
          namaLengkap: existing.namaLengkap,
          tingkat,
          desaKelurahan: existing.desaKelurahan,
          jabatanLama: existing.jabatan,
          jabatanBaru: '—',
          status: 'Berakhir',
          keterangan: 'Dihapus dari daftar pengurus (data anggota tetap tersimpan)',
          actor: req.currentUser!.username,
        });
        await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'HAPUS', sheetName, `Melepas ${existing.namaLengkap} (${existing.idAnggota}) dari jabatan ${existing.jabatan}.`);
        invalidateCache(req.spreadsheetId!);
      });
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof Error && 'statusCode' in err) {
        res.status(Number((err as Error & { statusCode: number }).statusCode)).json({ error: err.message });
        return;
      }
      handleError(res, err);
    }
  });

  router.get('/riwayat-jabatan', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const tingkat = String(req.query.tingkat ?? '').trim().toUpperCase();
      const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, false);
      let items = parseRiwayatJabatan(snapshot);
      if (tingkat) items = items.filter((r) => r.tingkat.toUpperCase() === tingkat);
      if (!req.permissions!.isAllRegions) {
        items = items.filter((r) => !r.desaKelurahan || canAccessVillage(req.currentUser!, r.desaKelurahan));
      }
      res.json({ items });
    } catch (err) {
      handleError(res, err);
    }
  });

  // Register jabatan, wilayah, rapat, absensi, reports, users, logs, settings, audit, backup/restore routes
  registerAdminRoutes(router);

  return router;
}
