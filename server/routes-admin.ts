import fs from 'node:fs';
import path from 'node:path';
import type { Router } from 'express';
import { z } from 'zod';
import {
  CORE_SHEETS,
  OFFICIAL_VILLAGES,
  ROLES,
  SHEET_HEADERS,
  SUPPORTING_SHEETS,
  canAccessVillage,
  formatTimestamp,
  normalizeRole,
  normalizeVillageName,
  toIsoDate,
} from '../src/shared/schema.ts';
import type { JabatanRecord, SafeUser, UserRole } from '../src/shared/schema.ts';
import {
  appendActivityLog,
  appendRowsRaw,
  appendSupportingRow,
  auditSpreadsheet,
  batchWriteRaw,
  buildAlignedRow,
  clearRange,
  columnIndexToLetter,
  deleteSheetRow,
  ensureSheetWithHeaders,
  findColumnIndex,
  findSheetExact,
  getColumnFormulas,
  invalidateCache,
  listSpreadsheetDrivePermissions,
  loadSnapshot,
  migrateLegacyData,
  parseSheetFromSnapshot,
  quoteSheetName,
  syncMissingMemberIds,
  syncSpreadsheetDriveShare,
  updateMappedRowPreservingFormulas,
  withSpreadsheetLock,
  writeRangeRaw,
} from './sheets.ts';
import type { DriveShareResult } from './sheets.ts';
import { destroyUserSessions, generateUniqueId, hashPassword, updateSessionUser } from './security.ts';
import {
  computeWilayahStats,
  handleError,
  maskAnggotaForUser,
  maskPengurusForUser,
  parseAnggotaList,
  parseBackupLogs,
  parseJabatanList,
  parseKehadiranList,
  parseLogs,
  parsePengurusList,
  parseRapatList,
  parseSettings,
  parseUsers,
  parseWilayahList,
  requireAuth,
  sortPengurusByJabatan,
} from './helpers.ts';
import type { AuthedRequest } from './helpers.ts';

export function registerAdminRoutes(router: Router): void {
  // ===================== MASTER JABATAN =====================
  router.get('/jabatan', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, false);
      const tingkat = String(req.query.tingkat ?? '').trim().toUpperCase();
      let items = parseJabatanList(snapshot);
      if (tingkat) items = items.filter((j) => j.tingkat.toUpperCase() === tingkat);
      res.json({ items });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/jabatan', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canManageJabatan) {
        res.status(403).json({ error: 'Tidak berwenang mengelola master jabatan.' });
        return;
      }
      const schema = z.object({
        tingkat: z.enum(['DPC', 'DPRt']),
        namaJabatan: z.string().trim().min(2).max(100),
        urutan: z.coerce.number().int().min(1).max(999).default(1),
        status: z.enum(['Aktif', 'Tidak Aktif']).default('Aktif'),
      });
      const body = schema.parse(req.body);
      const created = await withSpreadsheetLock(req.spreadsheetId!, async () => {
        await ensureSheetWithHeaders(req.spreadsheetId!, req.googleToken!, CORE_SHEETS.JABATAN, SHEET_HEADERS[CORE_SHEETS.JABATAN]);
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const list = parseJabatanList(snapshot);
        const dup = list.find(
          (j) => j.tingkat === body.tingkat && j.namaJabatan.toLowerCase() === body.namaJabatan.toLowerCase(),
        );
        if (dup) throw Object.assign(new Error(`Jabatan "${body.namaJabatan}" untuk tingkat ${body.tingkat} sudah ada.`), { statusCode: 409 });

        const idJabatan = generateUniqueId(body.tingkat === 'DPC' ? 'JDPC' : 'JDPRT');
        const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.JABATAN);
        const headers = table.headers.length ? table.headers : [...SHEET_HEADERS[CORE_SHEETS.JABATAN]];
        const row = buildAlignedRow(headers, {
          idJabatan,
          tingkat: body.tingkat,
          namaJabatan: body.namaJabatan,
          urutan: String(body.urutan),
          status: body.status,
        });
        await appendRowsRaw(req.spreadsheetId!, req.googleToken!, table.sheetName, [row], table.headerRow);
        await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'TAMBAH', 'JABATAN', `Menambah jabatan ${body.namaJabatan} (${body.tingkat}).`);
        invalidateCache(req.spreadsheetId!);
        return { idJabatan, ...body };
      });
      res.status(201).json({ item: created });
    } catch (err) {
      if (err instanceof Error && 'statusCode' in err) {
        res.status(Number((err as Error & { statusCode: number }).statusCode)).json({ error: err.message });
        return;
      }
      handleError(res, err);
    }
  });

  router.put('/jabatan/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canManageJabatan) {
        res.status(403).json({ error: 'Tidak berwenang mengubah master jabatan.' });
        return;
      }
      const id = String(req.params.id ?? '').trim().toUpperCase();
      const schema = z.object({
        tingkat: z.enum(['DPC', 'DPRt']),
        namaJabatan: z.string().trim().min(2).max(100),
        urutan: z.coerce.number().int().min(1).max(999).default(1),
        status: z.enum(['Aktif', 'Tidak Aktif']).default('Aktif'),
      });
      const body = schema.parse(req.body);
      await withSpreadsheetLock(req.spreadsheetId!, async () => {
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const list = parseJabatanList(snapshot);
        const existing = list.find((j) => j.idJabatan.toUpperCase() === id);
        if (!existing || !existing.rowNumber) throw Object.assign(new Error('Jabatan tidak ditemukan.'), { statusCode: 404 });
        const dup = list.find(
          (j) => j.idJabatan.toUpperCase() !== id && j.tingkat === body.tingkat && j.namaJabatan.toLowerCase() === body.namaJabatan.toLowerCase(),
        );
        if (dup) throw Object.assign(new Error('Nama jabatan sudah digunakan pada tingkat ini.'), { statusCode: 409 });
        const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.JABATAN);
        await updateMappedRowPreservingFormulas(req.spreadsheetId!, req.googleToken!, table, existing.rowNumber, {
          tingkat: body.tingkat,
          namaJabatan: body.namaJabatan,
          urutan: String(body.urutan),
          status: body.status,
        });
        await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'UBAH', 'JABATAN', `Memperbarui jabatan ${id} – ${body.namaJabatan}.`);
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

  router.post('/jabatan/reorder-hierarchy', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canManageJabatan) {
        res.status(403).json({ error: 'Tidak berwenang merapikan urutan master jabatan.' });
        return;
      }
      const result = await withSpreadsheetLock(req.spreadsheetId!, async () => {
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.JABATAN);
        const sorted = parseJabatanList(snapshot);
        if (sorted.length === 0) {
          return { updatedCount: 0, skippedFormulaCount: 0, items: [] as JabatanRecord[] };
        }
        const urutanColIdx = findColumnIndex(table.normalizedHeaders, 'urutan');
        if (urutanColIdx < 0) {
          throw Object.assign(new Error('Kolom URUTAN tidak ditemukan pada sheet JABATAN.'), { statusCode: 400 });
        }
        const rowNumbers = sorted
          .map((j) => j.rowNumber)
          .filter((n): n is number => typeof n === 'number' && n > 0);
        if (rowNumbers.length === 0) {
          return { updatedCount: 0, skippedFormulaCount: 0, items: sorted };
        }
        const minRow = Math.min(...rowNumbers);
        const maxRow = Math.max(...rowNumbers);
        const formulas = await getColumnFormulas(
          req.spreadsheetId!,
          req.googleToken!,
          table.sheetName,
          urutanColIdx,
          minRow,
          maxRow,
        );
        const colLetter = columnIndexToLetter(urutanColIdx);
        const quotedSheet = quoteSheetName(table.sheetName);

        const counters: Record<'DPC' | 'DPRt', number> = { DPC: 0, DPRt: 0 };
        const updates: Array<{ range: string; values: unknown[][] }> = [];
        let skippedFormulaCount = 0;

        const updatedItems: JabatanRecord[] = sorted.map((item) => {
          counters[item.tingkat] += 1;
          const nextUrutan = counters[item.tingkat];
          if (!item.rowNumber) return item;
          const rawCell = formulas[item.rowNumber - minRow] ?? '';
          if (rawCell.startsWith('=')) {
            skippedFormulaCount += 1;
            return item;
          }
          if (rawCell.trim() !== String(nextUrutan)) {
            updates.push({
              range: `${quotedSheet}!${colLetter}${item.rowNumber}`,
              values: [[String(nextUrutan)]],
            });
          }
          return { ...item, urutan: nextUrutan };
        });

        if (updates.length > 0) {
          await batchWriteRaw(req.spreadsheetId!, req.googleToken!, updates);
          await appendActivityLog(
            req.spreadsheetId!,
            req.googleToken!,
            req.currentUser!.username,
            'UBAH',
            'JABATAN',
            `Merapikan ${updates.length} nomor urutan jabatan sesuai hierarki Ketua ke bawah.`,
          );
          invalidateCache(req.spreadsheetId!);
        }

        return { updatedCount: updates.length, skippedFormulaCount, items: updatedItems };
      });
      res.json(result);
    } catch (err) {
      if (err instanceof Error && 'statusCode' in err) {
        res.status(Number((err as Error & { statusCode: number }).statusCode)).json({ error: err.message });
        return;
      }
      handleError(res, err);
    }
  });

  router.delete('/jabatan/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canManageJabatan) {
        res.status(403).json({ error: 'Tidak berwenang menghapus master jabatan.' });
        return;
      }
      const id = String(req.params.id ?? '').trim().toUpperCase();
      await withSpreadsheetLock(req.spreadsheetId!, async () => {
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const existing = parseJabatanList(snapshot).find((j) => j.idJabatan.toUpperCase() === id);
        if (!existing || !existing.rowNumber) throw Object.assign(new Error('Jabatan tidak ditemukan.'), { statusCode: 404 });

        const targetName = existing.namaJabatan.toLowerCase();
        const usedByDpc = parsePengurusList(snapshot, 'DPC').some((p) => p.jabatan.toLowerCase() === targetName);
        const usedByDprt = parsePengurusList(snapshot, 'DPRt').some((p) => p.jabatan.toLowerCase() === targetName);
        const usedByAnggota = parseAnggotaList(snapshot).some((a) => a.jabatan.toLowerCase().includes(targetName) && a.statusKeanggotaan !== 'Arsip');
        if (usedByDpc || usedByDprt || usedByAnggota) {
          throw Object.assign(
            new Error(`Jabatan "${existing.namaJabatan}" sedang digunakan oleh pengurus/anggota. Nonaktifkan saja daripada menghapus.`),
            { statusCode: 409 },
          );
        }
        const meta = findSheetExact(snapshot.meta, CORE_SHEETS.JABATAN)!;
        await deleteSheetRow(req.spreadsheetId!, req.googleToken!, meta.sheetId, existing.rowNumber);
        await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'HAPUS', 'JABATAN', `Menghapus jabatan ${existing.namaJabatan} (${existing.tingkat}).`);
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

  // ===================== WILAYAH =====================
  router.get('/wilayah', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, false);
      const list = computeWilayahStats(
        parseWilayahList(snapshot),
        parseAnggotaList(snapshot),
        parsePengurusList(snapshot, 'DPRt'),
        req.currentUser!,
      );
      res.json({ items: list });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get('/wilayah/:nama/detail', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const nama = normalizeVillageName(String(req.params.nama ?? ''));
      if (!canAccessVillage(req.currentUser!, nama)) {
        res.status(403).json({ error: 'Tidak berwenang melihat data wilayah ini.' });
        return;
      }
      const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, false);
      const jabatanList = parseJabatanList(snapshot);
      const anggota = parseAnggotaList(snapshot)
        .filter((a) => a.desaKelurahan === nama && a.statusKeanggotaan !== 'Arsip')
        .map((a) => maskAnggotaForUser(a, req.permissions!));
      const dprt = sortPengurusByJabatan(
        parsePengurusList(snapshot, 'DPRt').filter((d) => d.desaKelurahan === nama),
        jabatanList,
        'DPRt',
        false,
      ).map((d) => maskPengurusForUser(d, req.permissions!));
      res.json({ desa: nama, anggota, dprt });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/wilayah', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canManageWilayah) {
        res.status(403).json({ error: 'Tidak berwenang menambah data wilayah.' });
        return;
      }
      const schema = z.object({
        kodeDesa: z.string().trim().min(2).max(12),
        desaKelurahan: z.string().trim().min(2).max(80),
        kecamatan: z.string().trim().max(80).default('CIKUPA'),
        kabupaten: z.string().trim().max(80).default('KABUPATEN TANGERANG'),
        status: z.enum(['Aktif', 'Tidak Aktif']).default('Aktif'),
        keterangan: z.string().trim().max(240).optional().default(''),
      });
      const body = schema.parse(req.body);
      const kode = body.kodeDesa.toUpperCase();
      const nama = body.desaKelurahan.toUpperCase();
      await withSpreadsheetLock(req.spreadsheetId!, async () => {
        await ensureSheetWithHeaders(req.spreadsheetId!, req.googleToken!, CORE_SHEETS.DESA_KELURAHAN, SHEET_HEADERS[CORE_SHEETS.DESA_KELURAHAN]);
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const list = parseWilayahList(snapshot);
        if (list.some((w) => w.kodeDesa.toUpperCase() === kode || w.desaKelurahan.toUpperCase() === nama)) {
          throw Object.assign(new Error('Kode atau nama desa sudah terdaftar.'), { statusCode: 409 });
        }
        const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.DESA_KELURAHAN);
        const headers = table.headers.length ? table.headers : [...SHEET_HEADERS[CORE_SHEETS.DESA_KELURAHAN]];
        const row = buildAlignedRow(headers, { ...body, kodeDesa: kode, desaKelurahan: nama });
        await appendRowsRaw(req.spreadsheetId!, req.googleToken!, table.sheetName, [row], table.headerRow);
        await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'TAMBAH', 'DESA_KELURAHAN', `Menambah wilayah ${nama} (${kode}).`);
        invalidateCache(req.spreadsheetId!);
      });
      res.status(201).json({ ok: true });
    } catch (err) {
      if (err instanceof Error && 'statusCode' in err) {
        res.status(Number((err as Error & { statusCode: number }).statusCode)).json({ error: err.message });
        return;
      }
      handleError(res, err);
    }
  });

  router.put('/wilayah/:kode', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canManageWilayah) {
        res.status(403).json({ error: 'Tidak berwenang mengubah data wilayah.' });
        return;
      }
      const kodeParam = String(req.params.kode ?? '').trim().toUpperCase();
      const schema = z.object({
        kodeDesa: z.string().trim().min(2).max(12),
        desaKelurahan: z.string().trim().min(2).max(80),
        kecamatan: z.string().trim().max(80).default('CIKUPA'),
        kabupaten: z.string().trim().max(80).default('KABUPATEN TANGERANG'),
        status: z.enum(['Aktif', 'Tidak Aktif']).default('Aktif'),
        keterangan: z.string().trim().max(240).optional().default(''),
      });
      const body = schema.parse(req.body);
      const newKode = body.kodeDesa.toUpperCase();
      const newNama = body.desaKelurahan.toUpperCase();
      await withSpreadsheetLock(req.spreadsheetId!, async () => {
        await ensureSheetWithHeaders(req.spreadsheetId!, req.googleToken!, CORE_SHEETS.DESA_KELURAHAN, SHEET_HEADERS[CORE_SHEETS.DESA_KELURAHAN]);
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const list = parseWilayahList(snapshot);
        const existing = list.find((w) => w.kodeDesa.toUpperCase() === kodeParam);
        const dup = list.some(
          (w) =>
            (!existing || w.kodeDesa.toUpperCase() !== kodeParam) &&
            (w.kodeDesa.toUpperCase() === newKode || w.desaKelurahan.toUpperCase() === newNama),
        );
        if (dup) {
          throw Object.assign(new Error('Kode atau nama desa sudah digunakan wilayah lain.'), { statusCode: 409 });
        }
        const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.DESA_KELURAHAN);
        if (!existing || !existing.rowNumber) {
          const headers = table.headers.length ? table.headers : [...SHEET_HEADERS[CORE_SHEETS.DESA_KELURAHAN]];
          await appendRowsRaw(req.spreadsheetId!, req.googleToken!, table.sheetName, [
            buildAlignedRow(headers, { ...body, kodeDesa: newKode, desaKelurahan: newNama }),
          ], table.headerRow);
        } else {
          await updateMappedRowPreservingFormulas(req.spreadsheetId!, req.googleToken!, table, existing.rowNumber, {
            kodeDesa: newKode,
            desaKelurahan: newNama,
            kecamatan: body.kecamatan,
            kabupaten: body.kabupaten,
            status: body.status,
            keterangan: body.keterangan,
          });
        }
        await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'UBAH', 'DESA_KELURAHAN', `Memperbarui wilayah ${newNama}.`);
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

  router.delete('/wilayah/:kode', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canManageWilayah) {
        res.status(403).json({ error: 'Tidak berwenang menghapus wilayah.' });
        return;
      }
      const kodeParam = String(req.params.kode ?? '').trim().toUpperCase();
      await withSpreadsheetLock(req.spreadsheetId!, async () => {
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const existing = parseWilayahList(snapshot).find((w) => w.kodeDesa.toUpperCase() === kodeParam);
        if (!existing || !existing.rowNumber) throw Object.assign(new Error('Wilayah tidak ditemukan di sheet DESA_KELURAHAN.'), { statusCode: 404 });
        const hasMembers = parseAnggotaList(snapshot).some((a) => a.desaKelurahan === existing.desaKelurahan);
        const hasDprt = parsePengurusList(snapshot, 'DPRt').some((d) => d.desaKelurahan === existing.desaKelurahan);
        const hasUsers = parseUsers(snapshot).some((u) => normalizeVillageName(u.user.wilayahAkses) === existing.desaKelurahan);
        if (hasMembers || hasDprt || hasUsers) {
          throw Object.assign(new Error(`Wilayah ${existing.desaKelurahan} masih memiliki relasi anggota/pengurus/pengguna dan tidak dapat dihapus.`), { statusCode: 409 });
        }
        const meta = findSheetExact(snapshot.meta, CORE_SHEETS.DESA_KELURAHAN)!;
        await deleteSheetRow(req.spreadsheetId!, req.googleToken!, meta.sheetId, existing.rowNumber);
        await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'HAPUS', 'DESA_KELURAHAN', `Menghapus wilayah ${existing.desaKelurahan}.`);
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

  // ===================== RAPAT =====================
  const rapatSchema = z.object({
    judulRapat: z.string().trim().min(2).max(160),
    jenisRapat: z.string().trim().max(80).default('Rapat Harian'),
    tanggal: z.string().trim().min(8),
    waktu: z.string().trim().max(30).optional().default(''),
    tempat: z.string().trim().max(160).optional().default(''),
    tingkat: z.string().trim().max(30).default('DPC'),
    desaKelurahan: z.string().trim().max(80).optional().default('SEMUA'),
    agenda: z.string().trim().max(1000).optional().default(''),
    penanggungJawab: z.string().trim().max(120).optional().default(''),
    hasilRapat: z.string().trim().max(2000).optional().default(''),
    notulen: z.string().trim().max(5000).optional().default(''),
    statusRapat: z.string().trim().max(40).default('Terjadwal'),
  });

  router.get('/rapat', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, false);
      const q = String(req.query.q ?? '').trim().toLowerCase();
      const status = String(req.query.status ?? '').trim();
      const dateFrom = toIsoDate(req.query.dateFrom ?? '');
      const dateTo = toIsoDate(req.query.dateTo ?? '');
      let items = parseRapatList(snapshot).filter(
        (r) => req.permissions!.isAllRegions || r.desaKelurahan === 'SEMUA' || canAccessVillage(req.currentUser!, r.desaKelurahan),
      );
      if (status) items = items.filter((r) => r.statusRapat.toLowerCase() === status.toLowerCase());
      if (dateFrom) items = items.filter((r) => r.tanggal >= dateFrom);
      if (dateTo) items = items.filter((r) => r.tanggal <= dateTo);
      if (q) items = items.filter((r) => [r.judulRapat, r.tempat, r.agenda, r.penanggungJawab, r.jenisRapat].some((v) => v.toLowerCase().includes(q)));
      res.json({ items });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/rapat', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canManageRapat) {
        res.status(403).json({ error: 'Tidak berwenang menambah data rapat.' });
        return;
      }
      const body = rapatSchema.parse(req.body);
      const desa = req.permissions!.isAllRegions ? (normalizeVillageName(body.desaKelurahan) || 'SEMUA') : req.permissions!.allowedVillage!;
      const created = await withSpreadsheetLock(req.spreadsheetId!, async () => {
        await ensureSheetWithHeaders(req.spreadsheetId!, req.googleToken!, CORE_SHEETS.RAPAT, SHEET_HEADERS[CORE_SHEETS.RAPAT]);
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const idRapat = generateUniqueId('RPT');
        const now = formatTimestamp();
        const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.RAPAT);
        const headers = table.headers.length ? table.headers : [...SHEET_HEADERS[CORE_SHEETS.RAPAT]];
        await appendRowsRaw(req.spreadsheetId!, req.googleToken!, table.sheetName, [
          buildAlignedRow(headers, { ...body, idRapat, tanggal: toIsoDate(body.tanggal), desaKelurahan: desa, dibuatPada: now }),
        ], table.headerRow);
        await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'TAMBAH', 'RAPAT', `Menambah rapat ${idRapat} – ${body.judulRapat}.`);
        invalidateCache(req.spreadsheetId!);
        return { idRapat, ...body, tanggal: toIsoDate(body.tanggal), desaKelurahan: desa, dibuatPada: now };
      });
      res.status(201).json({ item: created });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.put('/rapat/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canManageRapat) {
        res.status(403).json({ error: 'Tidak berwenang mengubah data rapat.' });
        return;
      }
      const id = String(req.params.id ?? '').trim().toUpperCase();
      const body = rapatSchema.parse(req.body);
      await withSpreadsheetLock(req.spreadsheetId!, async () => {
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const existing = parseRapatList(snapshot).find((r) => r.idRapat.toUpperCase() === id);
        if (!existing || !existing.rowNumber) throw Object.assign(new Error('Data rapat tidak ditemukan.'), { statusCode: 404 });
        if (!req.permissions!.isAllRegions && existing.desaKelurahan !== req.permissions!.allowedVillage) {
          throw Object.assign(new Error('Tidak berwenang mengubah rapat wilayah lain atau tingkat DPC.'), { statusCode: 403 });
        }
        const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.RAPAT);
        await updateMappedRowPreservingFormulas(req.spreadsheetId!, req.googleToken!, table, existing.rowNumber, {
          ...body,
          tanggal: toIsoDate(body.tanggal),
          desaKelurahan: req.permissions!.isAllRegions ? (normalizeVillageName(body.desaKelurahan) || 'SEMUA') : existing.desaKelurahan,
        });
        await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'UBAH', 'RAPAT', `Memperbarui rapat ${existing.idRapat} – ${body.judulRapat}.`);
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

  router.delete('/rapat/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canDeleteRapat) {
        res.status(403).json({ error: 'Tidak berwenang menghapus data rapat.' });
        return;
      }
      const id = String(req.params.id ?? '').trim().toUpperCase();
      await withSpreadsheetLock(req.spreadsheetId!, async () => {
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const existing = parseRapatList(snapshot).find((r) => r.idRapat.toUpperCase() === id);
        if (!existing || !existing.rowNumber) throw Object.assign(new Error('Data rapat tidak ditemukan.'), { statusCode: 404 });
        if (!req.permissions!.isAllRegions && existing.desaKelurahan !== req.permissions!.allowedVillage) {
          throw Object.assign(new Error('Tidak berwenang menghapus rapat wilayah lain atau tingkat DPC.'), { statusCode: 403 });
        }
        const meta = findSheetExact(snapshot.meta, CORE_SHEETS.RAPAT)!;
        await deleteSheetRow(req.spreadsheetId!, req.googleToken!, meta.sheetId, existing.rowNumber);
        await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'HAPUS', 'RAPAT', `Menghapus rapat ${existing.idRapat} – ${existing.judulRapat}.`);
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

  // ===================== ABSENSI / DAFTAR HADIR =====================
  router.get('/absensi', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, false);
      const idRapat = String(req.query.idRapat ?? '').trim().toUpperCase();
      let items = parseKehadiranList(snapshot).filter((k) => canAccessVillage(req.currentUser!, k.desaKelurahan));
      if (idRapat) items = items.filter((k) => k.idRapat.toUpperCase() === idRapat);
      res.json({ items });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/absensi/bulk', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canManageAbsensi) {
        res.status(403).json({ error: 'Tidak berwenang mencatat absensi.' });
        return;
      }
      const schema = z.object({
        idRapat: z.string().trim().min(1),
        entries: z.array(z.object({
          idAnggota: z.string().trim().min(1),
          namaLengkap: z.string().trim().min(1),
          desaKelurahan: z.string().trim().optional().default(''),
          jabatan: z.string().trim().optional().default(''),
          statusKehadiran: z.enum(['Hadir', 'Izin', 'Sakit', 'Tanpa Keterangan']),
          jamKehadiran: z.string().trim().max(20).optional().default(''),
          catatan: z.string().trim().max(200).optional().default(''),
        })).min(1).max(1000),
      });
      const body = schema.parse(req.body);

      const saved = await withSpreadsheetLock(req.spreadsheetId!, async () => {
        await ensureSheetWithHeaders(req.spreadsheetId!, req.googleToken!, CORE_SHEETS.DAFTAR_HADIR, SHEET_HEADERS[CORE_SHEETS.DAFTAR_HADIR]);
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const rapat = parseRapatList(snapshot).find((r) => r.idRapat.toUpperCase() === body.idRapat.toUpperCase());
        if (!rapat) throw Object.assign(new Error('Rapat yang dipilih tidak ditemukan.'), { statusCode: 404 });

        const existing = parseKehadiranList(snapshot).filter((k) => k.idRapat.toUpperCase() === rapat.idRapat.toUpperCase());
        const existingMap = new Map(existing.map((k) => [k.idAnggota.toUpperCase(), k]));
        const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.DAFTAR_HADIR);
        const headers = table.headers.length ? table.headers : [...SHEET_HEADERS[CORE_SHEETS.DAFTAR_HADIR]];

        const toAppend: string[][] = [];
        let updatedCount = 0;

        for (const entry of body.entries) {
          const desa = normalizeVillageName(entry.desaKelurahan);
          if (desa && !canAccessVillage(req.currentUser!, desa)) continue;
          const prev = existingMap.get(entry.idAnggota.toUpperCase());
          const jam = entry.jamKehadiran || (entry.statusKehadiran === 'Hadir' ? formatTimestamp().slice(11, 16) : '');
          if (prev && prev.rowNumber) {
            await updateMappedRowPreservingFormulas(req.spreadsheetId!, req.googleToken!, table, prev.rowNumber, {
              statusKehadiran: entry.statusKehadiran,
              jamKehadiran: jam,
              catatan: entry.catatan,
              dicatatOleh: req.currentUser!.username,
            });
            updatedCount++;
          } else {
            toAppend.push(
              buildAlignedRow(headers, {
                idKehadiran: generateUniqueId('ABS'),
                idRapat: rapat.idRapat,
                judulRapat: rapat.judulRapat,
                tanggal: rapat.tanggal,
                idAnggota: entry.idAnggota,
                namaLengkap: entry.namaLengkap,
                desaKelurahan: desa,
                jabatan: entry.jabatan,
                statusKehadiran: entry.statusKehadiran,
                jamKehadiran: jam,
                catatan: entry.catatan,
                dicatatOleh: req.currentUser!.username,
              }),
            );
          }
        }

        if (toAppend.length > 0) {
          await appendRowsRaw(req.spreadsheetId!, req.googleToken!, table.sheetName, toAppend, table.headerRow);
        }
        await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'ABSENSI', 'DAFTAR_HADIR', `Simpan absensi rapat ${rapat.judulRapat}: ${toAppend.length} baru, ${updatedCount} diperbarui.`);
        invalidateCache(req.spreadsheetId!);
        return { inserted: toAppend.length, updated: updatedCount };
      });
      res.json(saved);
    } catch (err) {
      if (err instanceof Error && 'statusCode' in err) {
        res.status(Number((err as Error & { statusCode: number }).statusCode)).json({ error: err.message });
        return;
      }
      handleError(res, err);
    }
  });

  router.delete('/absensi/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canDeleteAnggota) {
        res.status(403).json({ error: 'Tidak berwenang menghapus data kehadiran.' });
        return;
      }
      const id = String(req.params.id ?? '').trim().toUpperCase();
      await withSpreadsheetLock(req.spreadsheetId!, async () => {
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const existing = parseKehadiranList(snapshot).find((k) => k.idKehadiran.toUpperCase() === id);
        if (!existing || !existing.rowNumber) throw Object.assign(new Error('Data kehadiran tidak ditemukan.'), { statusCode: 404 });
        if (!canAccessVillage(req.currentUser!, existing.desaKelurahan)) {
          throw Object.assign(new Error('Tidak berwenang menghapus absensi wilayah lain.'), { statusCode: 403 });
        }
        const meta = findSheetExact(snapshot.meta, CORE_SHEETS.DAFTAR_HADIR)!;
        await deleteSheetRow(req.spreadsheetId!, req.googleToken!, meta.sheetId, existing.rowNumber);
        await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'HAPUS', 'DAFTAR_HADIR', `Menghapus absensi ${existing.namaLengkap} (${existing.idKehadiran}).`);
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

  // ===================== REPORTS (ALL 13) =====================
  router.get('/reports/:type', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const type = String(req.params.type ?? '');
      const desa = normalizeVillageName(req.query.desa ?? '');
      const gender = String(req.query.gender ?? '').trim();
      const idRapat = String(req.query.idRapat ?? '').trim().toUpperCase();
      const dateFrom = toIsoDate(req.query.dateFrom ?? '');
      const dateTo = toIsoDate(req.query.dateTo ?? '');

      const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, false);
      const user = req.currentUser!;
      const perms = req.permissions!;

      const allAnggota = parseAnggotaList(snapshot)
        .filter((a) => a.statusKeanggotaan !== 'Arsip' && canAccessVillage(user, a.desaKelurahan))
        .map((a) => maskAnggotaForUser(a, perms));
      const jabatanList = parseJabatanList(snapshot);
      const dpc = sortPengurusByJabatan(parsePengurusList(snapshot, 'DPC'), jabatanList, 'DPC', false).map((p) =>
        maskPengurusForUser(p, perms),
      );
      const dprt = sortPengurusByJabatan(
        parsePengurusList(snapshot, 'DPRt').filter((p) => canAccessVillage(user, p.desaKelurahan)),
        jabatanList,
        'DPRt',
        true,
      ).map((p) => maskPengurusForUser(p, perms));

      const mapAnggotaRow = (a: (typeof allAnggota)[number], i: number) => [
        String(i + 1), a.idAnggota, a.namaLengkap, a.nik || '—', a.jenisKelamin || '—',
        a.desaKelurahan || '—', a.noTelepon || '—', a.jabatan || '—', a.statusKeanggotaan,
      ];
      const anggotaCols = ['No', 'ID Anggota', 'Nama Lengkap', 'NIK', 'L/P', 'Desa / Kelurahan', 'No. HP / WA', 'Jabatan', 'Status'];

      let title = 'Laporan Organisasi';
      let subtitle = perms.isAllRegions ? 'Seluruh Kecamatan Cikupa' : `Wilayah ${perms.allowedVillage}`;
      let columns: string[] = [];
      let rows: string[][] = [];

      switch (type) {
        case 'all-anggota': {
          title = 'Daftar Seluruh Anggota';
          columns = anggotaCols;
          rows = allAnggota.map(mapAnggotaRow);
          break;
        }
        case 'anggota-per-desa': {
          title = desa ? `Daftar Anggota Desa / Kelurahan ${desa}` : 'Daftar Anggota per Desa / Kelurahan';
          columns = anggotaCols;
          const filtered = desa ? allAnggota.filter((a) => a.desaKelurahan === desa) : [...allAnggota].sort((a, b) => a.desaKelurahan.localeCompare(b.desaKelurahan));
          rows = filtered.map(mapAnggotaRow);
          break;
        }
        case 'anggota-aktif': {
          title = 'Daftar Anggota Aktif';
          columns = anggotaCols;
          rows = allAnggota.filter((a) => a.statusKeanggotaan === 'Aktif' && (!desa || a.desaKelurahan === desa)).map(mapAnggotaRow);
          break;
        }
        case 'anggota-tidak-aktif': {
          title = 'Daftar Anggota Tidak Aktif';
          columns = anggotaCols;
          rows = allAnggota.filter((a) => a.statusKeanggotaan === 'Tidak Aktif' && (!desa || a.desaKelurahan === desa)).map(mapAnggotaRow);
          break;
        }
        case 'anggota-gender': {
          title = gender ? `Daftar Anggota – ${gender}` : 'Daftar Anggota Berdasarkan Jenis Kelamin';
          columns = anggotaCols;
          rows = allAnggota
            .filter((a) => (!gender || a.jenisKelamin === gender) && (!desa || a.desaKelurahan === desa))
            .sort((a, b) => a.jenisKelamin.localeCompare(b.jenisKelamin))
            .map(mapAnggotaRow);
          break;
        }
        case 'pengurus-dpc':
        case 'struktur-dpc': {
          title = type === 'struktur-dpc' ? 'Struktur Organisasi Pengurus DPC Kecamatan Cikupa' : 'Daftar Pengurus DPC Kecamatan Cikupa';
          columns = ['No', 'Jabatan', 'ID Anggota', 'Nama Lengkap', 'Desa / Kelurahan', 'No. HP / WA', 'Email', 'Status'];
          rows = dpc
            .filter((p) => type === 'pengurus-dpc' || p.statusPengurus === 'Aktif')
            .map((p, i) => [String(i + 1), p.jabatan, p.idAnggota, p.namaLengkap, p.desaKelurahan, p.noTelepon || '—', p.email || '—', p.statusPengurus]);
          break;
        }
        case 'pengurus-dprt':
        case 'struktur-dprt': {
          title = type === 'struktur-dprt' ? 'Struktur Organisasi Pengurus DPRt' : 'Daftar Pengurus DPRt per Desa / Kelurahan';
          columns = ['No', 'Desa / Kelurahan', 'Jabatan', 'ID Anggota', 'Nama Lengkap', 'No. HP / WA', 'Status'];
          rows = dprt
            .filter((p) => (!desa || p.desaKelurahan === desa) && (type === 'pengurus-dprt' || p.statusPengurus === 'Aktif'))
            .map((p, i) => [String(i + 1), p.desaKelurahan, p.jabatan, p.idAnggota, p.namaLengkap, p.noTelepon || '—', p.statusPengurus]);
          break;
        }
        case 'rekap-wilayah': {
          title = 'Rekapitulasi Anggota Seluruh Wilayah';
          columns = ['No', 'Kode', 'Desa / Kelurahan', 'Total', 'Aktif', 'Belum Verifikasi', 'Tidak Aktif', 'Laki-laki', 'Perempuan', 'DPRt Aktif'];
          const stats = computeWilayahStats(parseWilayahList(snapshot), parseAnggotaList(snapshot), parsePengurusList(snapshot, 'DPRt'), user);
          rows = stats.map((w, i) => [
            String(i + 1), w.kodeDesa, w.desaKelurahan,
            String(w.totalAnggota ?? 0), String(w.aktif ?? 0), String(w.belumVerifikasi ?? 0),
            String(w.tidakAktif ?? 0), String(w.lakiLaki ?? 0), String(w.perempuan ?? 0), String(w.jumlahDprt ?? 0),
          ]);
          break;
        }
        case 'laporan-rapat': {
          title = 'Laporan Rapat & Kegiatan Organisasi';
          columns = ['No', 'Tanggal', 'Judul Rapat', 'Jenis', 'Tingkat', 'Tempat', 'Penanggung Jawab', 'Status'];
          rows = parseRapatList(snapshot)
            .filter(
              (r) =>
                (perms.isAllRegions || r.desaKelurahan === 'SEMUA' || canAccessVillage(user, r.desaKelurahan)) &&
                (!dateFrom || r.tanggal >= dateFrom) &&
                (!dateTo || r.tanggal <= dateTo),
            )
            .map((r, i) => [String(i + 1), r.tanggal, r.judulRapat, r.jenisRapat, r.tingkat, r.tempat || '—', r.penanggungJawab || '—', r.statusRapat]);
          break;
        }
        case 'laporan-absensi': {
          title = 'Laporan Daftar Hadir / Absensi';
          columns = ['No', 'Tanggal', 'Rapat', 'ID Anggota', 'Nama Lengkap', 'Desa / Kelurahan', 'Status', 'Jam', 'Catatan'];
          rows = parseKehadiranList(snapshot)
            .filter((k) => canAccessVillage(user, k.desaKelurahan) && (!idRapat || k.idRapat.toUpperCase() === idRapat) && (!desa || k.desaKelurahan === desa))
            .map((k, i) => [String(i + 1), k.tanggal, k.judulRapat, k.idAnggota, k.namaLengkap, k.desaKelurahan || '—', k.statusKehadiran, k.jamKehadiran || '—', k.catatan || '—']);
          break;
        }
        case 'laporan-aktivitas': {
          if (!perms.canViewLogs) {
            res.status(403).json({ error: 'Tidak berwenang melihat laporan aktivitas.' });
            return;
          }
          title = 'Laporan Aktivitas Pengguna';
          columns = ['No', 'Waktu', 'Pengguna', 'Aksi', 'Modul / Sumber', 'Keterangan'];
          rows = parseLogs(snapshot)
            .filter((l) => (!dateFrom || l.timestamp.slice(0, 10) >= dateFrom) && (!dateTo || l.timestamp.slice(0, 10) <= dateTo))
            .slice(0, 1000)
            .map((l, i) => [String(i + 1), l.timestamp, l.user, l.aksi, l.sumber, l.keterangan]);
          break;
        }
        default:
          res.status(404).json({ error: 'Jenis laporan tidak dikenali.' });
          return;
      }

      if (desa) subtitle = `Desa / Kelurahan ${desa}`;
      res.json({ type, title, subtitle, generatedAt: formatTimestamp(), columns, rows, total: rows.length });
    } catch (err) {
      handleError(res, err);
    }
  });

  // ===================== USERS (SUPER ADMIN ONLY) =====================
  router.get('/users', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canManageUsers) {
        res.status(403).json({ error: 'Hanya Super Admin yang dapat mengelola pengguna.' });
        return;
      }
      const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, false);
      res.json({ items: parseUsers(snapshot).map((u) => u.user) });
    } catch (err) {
      handleError(res, err);
    }
  });

  const VALID_VILLAGE_NAMES = new Set(OFFICIAL_VILLAGES.map((v) => v.nama));

  const resolveUserWilayahAkses = (role: UserRole, raw: string): string => {
    if (role === 'SUPER ADMIN' || role === 'ADMIN DPC') {
      return 'SEMUA';
    }
    const normalized = normalizeVillageName(raw);
    const isAllKeyword = !normalized || normalized === 'SEMUA' || normalized === 'ALL' || normalized === 'KECAMATAN CIKUPA';
    if (role === 'ADMIN DPRt') {
      if (isAllKeyword || !VALID_VILLAGE_NAMES.has(normalized)) {
        throw Object.assign(
          new Error('Admin DPRt wajib memiliki batas wilayah satu desa/kelurahan resmi Kecamatan Cikupa.'),
          { statusCode: 400 },
        );
      }
      return normalized;
    }
    if (isAllKeyword) {
      return 'SEMUA';
    }
    if (!VALID_VILLAGE_NAMES.has(normalized)) {
      throw Object.assign(
        new Error('Wilayah akses harus berupa SEMUA atau salah satu desa/kelurahan resmi Kecamatan Cikupa.'),
        { statusCode: 400 },
      );
    }
    return normalized;
  };

  const normalizeApprovedEmail = (raw: string): string => {
    const email = String(raw ?? '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim().toLowerCase();
    if (!email) return '';
    if (email.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw Object.assign(
        new Error('Format Email Disetujui tidak valid.'),
        { statusCode: 400 },
      );
    }
    return email;
  };

  const ensureUsersEmailHeader = async (
    spreadsheetId: string,
    accessToken: string,
    table: ReturnType<typeof parseSheetFromSnapshot>,
  ) => {
    const existingIdx = findColumnIndex(table.normalizedHeaders, 'email');
    if (existingIdx >= 0) return table;
    const nextIdx = table.headers.length;
    const colLetter = columnIndexToLetter(nextIdx);
    const headerLabel = 'Email Disetujui';
    await writeRangeRaw(
      spreadsheetId,
      accessToken,
      `${quoteSheetName(table.sheetName)}!${colLetter}${table.headerRow}`,
      [[headerLabel]],
    );
    return {
      ...table,
      headers: [...table.headers, headerLabel],
      normalizedHeaders: [...table.normalizedHeaders, 'EMAILDISETUJUI'],
    };
  };

  router.post('/users', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canManageUsers) {
        res.status(403).json({ error: 'Hanya Super Admin yang dapat menambah pengguna.' });
        return;
      }
      const schema = z.object({
        namaLengkap: z.string().trim().min(2, 'Nama lengkap minimal 2 karakter').max(120),
        username: z.preprocess(
          (val) =>
            typeof val === 'string'
              ? val.replace(/[\u200B-\u200D\uFEFF]/g, '').trim().replace(/^@+/, '').trim()
              : val,
          z
            .string()
            .min(3, 'Username minimal 3 karakter')
            .max(60)
            .regex(/^[a-zA-Z0-9._-]+$/, 'Username hanya boleh huruf, angka, titik, underscore, atau strip'),
        ),
        password: z.string().min(8, 'Kata sandi minimal 8 karakter').max(128),
        role: z.enum(ROLES),
        wilayahAkses: z.string().trim().max(80).default('SEMUA'),
        statusAkun: z.enum(['Aktif', 'Nonaktif']).default('Aktif'),
        email: z.string().trim().max(160).optional().default(''),
      });
      const body = schema.parse(req.body);
      const role = normalizeRole(body.role);
      const wilayah = resolveUserWilayahAkses(role, body.wilayahAkses);
      const approvedEmail = normalizeApprovedEmail(body.email);

      const created = await withSpreadsheetLock(req.spreadsheetId!, async () => {
        await ensureSheetWithHeaders(req.spreadsheetId!, req.googleToken!, CORE_SHEETS.USERS, SHEET_HEADERS[CORE_SHEETS.USERS]);
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const list = parseUsers(snapshot);
        if (list.some((u) => u.user.username.toLowerCase() === body.username.toLowerCase())) {
          throw Object.assign(new Error('Username sudah digunakan.'), { statusCode: 409 });
        }
        if (approvedEmail && list.some((u) => (u.user.email || '').toLowerCase() === approvedEmail)) {
          throw Object.assign(new Error('Email Disetujui sudah dipakai oleh akun pengguna lain.'), { statusCode: 409 });
        }
        const idUser = generateUniqueId('USR');
        const passwordHash = await hashPassword(body.password);
        const now = formatTimestamp();
        let table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.USERS);
        if (approvedEmail && table.headers.length > 0) {
          table = await ensureUsersEmailHeader(req.spreadsheetId!, req.googleToken!, table);
        }
        const headers = table.headers.length ? table.headers : [...SHEET_HEADERS[CORE_SHEETS.USERS]];
        await appendRowsRaw(req.spreadsheetId!, req.googleToken!, table.sheetName, [
          buildAlignedRow(headers, {
            idUser,
            namaLengkap: body.namaLengkap,
            username: body.username,
            passwordHash,
            role,
            tingkatAkses: role === 'ADMIN DPRt' ? 'DPRt' : 'DPC',
            wilayahAkses: wilayah,
            statusAkun: body.statusAkun,
            terakhirLogin: '',
            dibuatPada: now,
            email: approvedEmail,
          }),
        ], table.headerRow);
        let driveShare: DriveShareResult | undefined;
        if (approvedEmail && body.statusAkun === 'Aktif') {
          driveShare = await syncSpreadsheetDriveShare(req.spreadsheetId!, req.googleToken!, {
            email: approvedEmail,
            appRole: role,
            action: 'grant',
          });
        }
        await appendActivityLog(
          req.spreadsheetId!,
          req.googleToken!,
          req.currentUser!.username,
          'TAMBAH',
          'USERS',
          `Membuat pengguna ${body.username} (${role}, ${wilayah}${approvedEmail ? `, email: ${approvedEmail}` : ''}${driveShare ? ` · Drive: ${driveShare.status}` : ''}).`,
        );
        invalidateCache(req.spreadsheetId!);
        return {
          item: {
            idUser,
            namaLengkap: body.namaLengkap,
            username: body.username,
            role,
            tingkatAkses: role === 'ADMIN DPRt' ? 'DPRt' : 'DPC',
            wilayahAkses: wilayah,
            statusAkun: body.statusAkun,
            terakhirLogin: '',
            dibuatPada: now,
            email: approvedEmail,
          } satisfies SafeUser,
          driveShare,
        };
      });
      res.status(201).json(created);
    } catch (err) {
      if (err instanceof Error && 'statusCode' in err) {
        res.status(Number((err as Error & { statusCode: number }).statusCode)).json({ error: err.message });
        return;
      }
      handleError(res, err);
    }
  });

  router.put('/users/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canManageUsers) {
        res.status(403).json({ error: 'Hanya Super Admin yang dapat mengubah pengguna.' });
        return;
      }
      const id = String(req.params.id ?? '').trim().toUpperCase();
      const schema = z.object({
        namaLengkap: z.string().trim().min(2).max(120),
        role: z.enum(ROLES),
        wilayahAkses: z.string().trim().max(80).default('SEMUA'),
        statusAkun: z.enum(['Aktif', 'Nonaktif']).default('Aktif'),
        email: z.string().trim().max(160).optional(),
      });
      const body = schema.parse(req.body);
      const role = normalizeRole(body.role);
      const wilayah = resolveUserWilayahAkses(role, body.wilayahAkses);
      const tingkatAkses = role === 'ADMIN DPRt' ? 'DPRt' : 'DPC';
      const hasEmailField = body.email !== undefined;
      const approvedEmail = hasEmailField ? normalizeApprovedEmail(body.email!) : undefined;

      const outcome = await withSpreadsheetLock(req.spreadsheetId!, async () => {
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const list = parseUsers(snapshot);
        const found = list.find((u) => u.user.idUser.toUpperCase() === id);
        if (!found) throw Object.assign(new Error('Pengguna tidak ditemukan.'), { statusCode: 404 });
        if (found.user.username.toLowerCase() === req.currentUser!.username.toLowerCase() && (body.statusAkun !== 'Aktif' || role !== 'SUPER ADMIN')) {
          throw Object.assign(new Error('Anda tidak dapat menonaktifkan atau menurunkan peran akun sendiri.'), { statusCode: 400 });
        }
        if (
          approvedEmail &&
          list.some(
            (u) =>
              u.user.idUser.toUpperCase() !== id &&
              (u.user.email || '').toLowerCase() === approvedEmail,
          )
        ) {
          throw Object.assign(new Error('Email Disetujui sudah dipakai oleh akun pengguna lain.'), { statusCode: 409 });
        }
        let table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.USERS);
        if (approvedEmail && table.headers.length > 0) {
          table = await ensureUsersEmailHeader(req.spreadsheetId!, req.googleToken!, table);
        }
        const updatePayload: Partial<Record<'namaLengkap' | 'role' | 'tingkatAkses' | 'wilayahAkses' | 'statusAkun' | 'email', string>> = {
          namaLengkap: body.namaLengkap,
          role,
          tingkatAkses,
          wilayahAkses: wilayah,
          statusAkun: body.statusAkun,
        };
        if (hasEmailField) {
          updatePayload.email = approvedEmail;
        }
        await updateMappedRowPreservingFormulas(req.spreadsheetId!, req.googleToken!, table, found.rowNumber, updatePayload);
        const previousEmail = (found.user.email || '').trim().toLowerCase();
        const finalEmail = hasEmailField ? approvedEmail! : previousEmail;
        if (body.statusAkun !== 'Aktif') {
          destroyUserSessions(req.spreadsheetId!, found.user.username);
        } else {
          updateSessionUser(req.spreadsheetId!, {
            ...found.user,
            namaLengkap: body.namaLengkap,
            role,
            tingkatAkses,
            wilayahAkses: wilayah,
            statusAkun: body.statusAkun,
            email: finalEmail,
          });
        }

        const otherActiveEmails = new Set(
          list
            .filter((u) => u.user.idUser.toUpperCase() !== id && u.user.statusAkun.toLowerCase() === 'aktif' && u.user.email)
            .map((u) => (u.user.email || '').trim().toLowerCase()),
        );
        let driveShare: DriveShareResult | undefined;
        let revokedDriveShare: DriveShareResult | undefined;

        if (previousEmail && previousEmail !== finalEmail && !otherActiveEmails.has(previousEmail)) {
          revokedDriveShare = await syncSpreadsheetDriveShare(req.spreadsheetId!, req.googleToken!, {
            email: previousEmail,
            appRole: found.user.role,
            action: 'revoke',
          });
        }
        if (body.statusAkun !== 'Aktif') {
          if (finalEmail && !otherActiveEmails.has(finalEmail)) {
            driveShare = await syncSpreadsheetDriveShare(req.spreadsheetId!, req.googleToken!, {
              email: finalEmail,
              appRole: role,
              action: 'revoke',
            });
          }
        } else if (finalEmail) {
          driveShare = await syncSpreadsheetDriveShare(req.spreadsheetId!, req.googleToken!, {
            email: finalEmail,
            appRole: role,
            action: 'grant',
          });
        }

        await appendActivityLog(
          req.spreadsheetId!,
          req.googleToken!,
          req.currentUser!.username,
          'UBAH',
          'USERS',
          `Memperbarui pengguna ${found.user.username} (${role}, ${wilayah}, ${body.statusAkun}${finalEmail ? `, email: ${finalEmail}` : ''}${driveShare ? ` · Drive: ${driveShare.status}` : ''}).`,
        );
        invalidateCache(req.spreadsheetId!);
        return { driveShare, revokedDriveShare };
      });
      res.json({ ok: true, ...outcome });
    } catch (err) {
      if (err instanceof Error && 'statusCode' in err) {
        res.status(Number((err as Error & { statusCode: number }).statusCode)).json({ error: err.message });
        return;
      }
      handleError(res, err);
    }
  });

  router.post('/users/:id/reset-password', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canManageUsers) {
        res.status(403).json({ error: 'Hanya Super Admin yang dapat mereset kata sandi.' });
        return;
      }
      const id = String(req.params.id ?? '').trim().toUpperCase();
      const { newPassword } = z.object({ newPassword: z.string().min(8).max(128) }).parse(req.body);
      await withSpreadsheetLock(req.spreadsheetId!, async () => {
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const found = parseUsers(snapshot).find((u) => u.user.idUser.toUpperCase() === id);
        if (!found) throw Object.assign(new Error('Pengguna tidak ditemukan.'), { statusCode: 404 });
        const hash = await hashPassword(newPassword);
        const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.USERS);
        await updateMappedRowPreservingFormulas(req.spreadsheetId!, req.googleToken!, table, found.rowNumber, {
          passwordHash: hash,
        });
        destroyUserSessions(req.spreadsheetId!, found.user.username);
        await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'RESET_PASSWORD', 'USERS', `Mereset kata sandi pengguna ${found.user.username}.`);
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

  router.delete('/users/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canManageUsers) {
        res.status(403).json({ error: 'Hanya Super Admin yang dapat menghapus pengguna.' });
        return;
      }
      const id = String(req.params.id ?? '').trim().toUpperCase();
      const outcome = await withSpreadsheetLock(req.spreadsheetId!, async () => {
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const list = parseUsers(snapshot);
        const found = list.find((u) => u.user.idUser.toUpperCase() === id);
        if (!found) throw Object.assign(new Error('Pengguna tidak ditemukan.'), { statusCode: 404 });
        if (found.user.username.toLowerCase() === req.currentUser!.username.toLowerCase()) {
          throw Object.assign(new Error('Tidak dapat menghapus akun yang sedang digunakan.'), { statusCode: 400 });
        }
        const meta = findSheetExact(snapshot.meta, CORE_SHEETS.USERS)!;
        await deleteSheetRow(req.spreadsheetId!, req.googleToken!, meta.sheetId, found.rowNumber);
        destroyUserSessions(req.spreadsheetId!, found.user.username);

        const deletedEmail = (found.user.email || '').trim().toLowerCase();
        const stillUsed = list.some(
          (u) =>
            u.user.idUser.toUpperCase() !== id &&
            u.user.statusAkun.toLowerCase() === 'aktif' &&
            (u.user.email || '').trim().toLowerCase() === deletedEmail,
        );
        let driveShare: DriveShareResult | undefined;
        if (deletedEmail && !stillUsed) {
          driveShare = await syncSpreadsheetDriveShare(req.spreadsheetId!, req.googleToken!, {
            email: deletedEmail,
            appRole: found.user.role,
            action: 'revoke',
          });
        }

        await appendActivityLog(
          req.spreadsheetId!,
          req.googleToken!,
          req.currentUser!.username,
          'HAPUS',
          'USERS',
          `Menghapus akun pengguna ${found.user.username}${driveShare ? ` · Drive: ${driveShare.status}` : ''}.`,
        );
        invalidateCache(req.spreadsheetId!);
        return { driveShare };
      });
      res.json({ ok: true, ...outcome });
    } catch (err) {
      if (err instanceof Error && 'statusCode' in err) {
        res.status(Number((err as Error & { statusCode: number }).statusCode)).json({ error: err.message });
        return;
      }
      handleError(res, err);
    }
  });

  // One-click Drive share sync for all active users with Email Disetujui
  router.post('/users/sync-drive-shares', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canManageUsers) {
        res.status(403).json({ error: 'Hanya Super Admin yang dapat menyinkronkan izin Google Drive.' });
        return;
      }
      const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
      const targets = parseUsers(snapshot)
        .map((u) => u.user)
        .filter((u) => u.statusAkun.toLowerCase() === 'aktif' && Boolean((u.email || '').trim()));

      if (targets.length === 0) {
        res.json({
          total: 0,
          shared: 0,
          updated: 0,
          alreadyShared: 0,
          skippedOwner: 0,
          failed: 0,
          needsScope: false,
          results: [],
        });
        return;
      }

      let cachedPermissions: Awaited<ReturnType<typeof listSpreadsheetDrivePermissions>> | undefined;
      try {
        cachedPermissions = await listSpreadsheetDrivePermissions(req.spreadsheetId!, req.googleToken!);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal membaca izin Google Drive.';
        const code = err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code ?? '') : '';
        res.json({
          total: targets.length,
          shared: 0,
          updated: 0,
          alreadyShared: 0,
          skippedOwner: 0,
          failed: targets.length,
          needsScope: code === 'DRIVE_SHARE_SCOPE_MISSING',
          results: targets.map((t) => ({
            idUser: t.idUser,
            username: t.username,
            email: t.email || '',
            status: code === 'DRIVE_SHARE_SCOPE_MISSING' ? 'needs_scope' : 'forbidden',
            message: msg,
          })),
        });
        return;
      }

      let shared = 0;
      let updated = 0;
      let alreadyShared = 0;
      let skippedOwner = 0;
      let failed = 0;
      let needsScope = false;
      const results: Array<DriveShareResult & { idUser: string; username: string }> = [];

      for (const u of targets) {
        const r = await syncSpreadsheetDriveShare(req.spreadsheetId!, req.googleToken!, {
          email: u.email || '',
          appRole: u.role,
          action: 'grant',
          cachedPermissions,
        });
        results.push({ ...r, idUser: u.idUser, username: u.username });
        if (r.status === 'shared') shared++;
        else if (r.status === 'updated') updated++;
        else if (r.status === 'already_shared') alreadyShared++;
        else if (r.status === 'skipped_owner') skippedOwner++;
        else {
          failed++;
          if (r.status === 'needs_scope') {
            needsScope = true;
            break;
          }
        }
      }

      await appendActivityLog(
        req.spreadsheetId!,
        req.googleToken!,
        req.currentUser!.username,
        'SYNC_DRIVE_SHARE',
        'USERS',
        `Sinkronisasi share Drive: ${shared} baru, ${updated} diperbarui, ${alreadyShared} sudah sesuai, ${failed} gagal.`,
      );
      res.json({
        total: targets.length,
        shared,
        updated,
        alreadyShared,
        skippedOwner,
        failed,
        needsScope,
        results,
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  // One-click Drive share for a single user
  router.post('/users/:id/share-drive', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canManageUsers) {
        res.status(403).json({ error: 'Hanya Super Admin yang dapat membagikan file Google Drive.' });
        return;
      }
      const id = String(req.params.id ?? '').trim().toUpperCase();
      const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
      const found = parseUsers(snapshot).find((u) => u.user.idUser.toUpperCase() === id);
      if (!found) {
        res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
        return;
      }
      const email = (found.user.email || '').trim().toLowerCase();
      if (!email) {
        res.status(400).json({ error: 'Akun ini belum memiliki Email Disetujui. Klik Edit untuk menambahkannya terlebih dahulu.' });
        return;
      }
      const driveShare = await syncSpreadsheetDriveShare(req.spreadsheetId!, req.googleToken!, {
        email,
        appRole: found.user.role,
        action: found.user.statusAkun.toLowerCase() === 'aktif' ? 'grant' : 'revoke',
      });
      await appendActivityLog(
        req.spreadsheetId!,
        req.googleToken!,
        req.currentUser!.username,
        'SHARE_DRIVE',
        'USERS',
        `Bagikan otomatis Drive untuk ${found.user.username} (${email}): ${driveShare.status}.`,
      );
      res.json({ ok: true, driveShare });
    } catch (err) {
      handleError(res, err);
    }
  });

  // ===================== LOG AKTIVITAS (IMMUTABLE READ-ONLY) =====================
  router.get('/logs', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canViewLogs) {
        res.status(403).json({ error: 'Peran Anda tidak diizinkan melihat log aktivitas.' });
        return;
      }
      const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, false);
      const q = String(req.query.q ?? '').trim().toLowerCase();
      const aksi = String(req.query.aksi ?? '').trim().toUpperCase();
      const sumber = String(req.query.sumber ?? '').trim().toUpperCase();
      const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
      const pageSize = Math.min(200, Math.max(10, parseInt(String(req.query.pageSize ?? '30'), 10) || 30));

      let items = parseLogs(snapshot);
      if (aksi) items = items.filter((l) => l.aksi.toUpperCase() === aksi);
      if (sumber) items = items.filter((l) => l.sumber.toUpperCase() === sumber);
      if (q) items = items.filter((l) => [l.user, l.aksi, l.sumber, l.keterangan, l.timestamp].some((v) => v.toLowerCase().includes(q)));

      const total = items.length;
      const start = (page - 1) * pageSize;
      res.json({ items: items.slice(start, start + pageSize), total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/logs/export', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const schema = z.object({
        sumber: z.string().trim().min(1).max(60),
        format: z.string().trim().min(1).max(20),
        detail: z.string().trim().max(240).optional().default(''),
      });
      const body = schema.parse(req.body);
      await appendActivityLog(
        req.spreadsheetId!,
        req.googleToken!,
        req.currentUser!.username,
        'EXPORT',
        body.sumber,
        `Export ${body.format.toUpperCase()}${body.detail ? ` – ${body.detail}` : ''}`,
      );
      res.json({ ok: true });
    } catch (err) {
      handleError(res, err);
    }
  });

  // ===================== SETTINGS =====================
  router.get('/settings', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, false);
      res.json({ items: parseSettings(snapshot) });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.put('/settings', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canManageSettings) {
        res.status(403).json({ error: 'Hanya Super Admin yang dapat mengubah pengaturan.' });
        return;
      }
      const schema = z.object({
        updates: z.array(z.object({
          kunci: z.string().trim().min(1).max(80),
          nilai: z.string().max(400),
          keterangan: z.string().max(240).optional().default(''),
        })).min(1).max(50),
      });
      const body = schema.parse(req.body);
      await withSpreadsheetLock(req.spreadsheetId!, async () => {
        await ensureSheetWithHeaders(req.spreadsheetId!, req.googleToken!, CORE_SHEETS.PENGATURAN, SHEET_HEADERS[CORE_SHEETS.PENGATURAN]);
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const table = parseSheetFromSnapshot(snapshot, CORE_SHEETS.PENGATURAN);
        const headers = table.headers.length ? table.headers : [...SHEET_HEADERS[CORE_SHEETS.PENGATURAN]];
        const now = formatTimestamp();
        const toAppend: string[][] = [];

        for (const u of body.updates) {
          const found = table.rows.find((r) => (r.record['KUNCI'] ?? '').toLowerCase() === u.kunci.toLowerCase());
          if (found) {
            await updateMappedRowPreservingFormulas(req.spreadsheetId!, req.googleToken!, table, found.rowNumber, {
              nilai: u.nilai,
              keterangan: u.keterangan || found.record['KETERANGAN'] || '',
              diperbaruiPada: now,
              diperbaruiOleh: req.currentUser!.username,
            });
          } else {
            toAppend.push(buildAlignedRow(headers, {
              kunci: u.kunci,
              nilai: u.nilai,
              keterangan: u.keterangan,
              diperbaruiPada: now,
              diperbaruiOleh: req.currentUser!.username,
            }));
          }
        }
        if (toAppend.length > 0) {
          await appendRowsRaw(req.spreadsheetId!, req.googleToken!, table.sheetName, toAppend, table.headerRow);
        }
        await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'UBAH_PENGATURAN', 'PENGATURAN', `Memperbarui ${body.updates.length} parameter pengaturan.`);
        invalidateCache(req.spreadsheetId!);
      });
      res.json({ ok: true });
    } catch (err) {
      handleError(res, err);
    }
  });

  // ===================== AUDIT & MIGRATION =====================
  router.get('/audit', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canAuditMigrate) {
        res.status(403).json({ error: 'Tidak berwenang menjalankan audit database.' });
        return;
      }
      const report = await auditSpreadsheet(req.spreadsheetId!, req.googleToken!);
      res.json(report);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/audit/init-supporting', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canManageSettings) {
        res.status(403).json({ error: 'Hanya Super Admin yang dapat membuat sheet pendukung.' });
        return;
      }
      const created: string[] = [];
      await withSpreadsheetLock(req.spreadsheetId!, async () => {
        for (const name of Object.values(SUPPORTING_SHEETS)) {
          const r = await ensureSheetWithHeaders(req.spreadsheetId!, req.googleToken!, name, SHEET_HEADERS[name]);
          if (r.created) created.push(name);
        }
        await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'INIT_SHEET', 'AUDIT_DATABASE', `Menyiapkan sheet pendukung: ${created.length ? created.join(', ') : 'semua sudah ada'}.`);
        invalidateCache(req.spreadsheetId!);
      });
      res.json({ created });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/audit/migrate', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canManageSettings) {
        res.status(403).json({ error: 'Hanya Super Admin yang dapat menjalankan migrasi.' });
        return;
      }
      const fillMissingStatus = req.body?.fillMissingStatus !== false;
      const backfillIdsToVillageSheets = req.body?.backfillIdsToVillageSheets !== false;
      const result = await withSpreadsheetLock(req.spreadsheetId!, () =>
        migrateLegacyData(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, {
          fillMissingStatus,
          backfillIdsToVillageSheets,
        }),
      );
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/audit/sync-ids', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canManageSettings) {
        res.status(403).json({ error: 'Hanya Super Admin yang dapat menyinkronkan ID Anggota.' });
        return;
      }
      const result = await withSpreadsheetLock(req.spreadsheetId!, () =>
        syncMissingMemberIds(req.spreadsheetId!, req.googleToken!, req.currentUser!.username),
      );
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  // ===================== BACKUP & RESTORE =====================
  router.get('/backup/logs', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canBackupRestore) {
        res.status(403).json({ error: 'Hanya Super Admin yang dapat mengakses backup.' });
        return;
      }
      const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, false);
      res.json({ items: parseBackupLogs(snapshot) });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/backup/create', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canBackupRestore) {
        res.status(403).json({ error: 'Hanya Super Admin yang dapat membuat backup.' });
        return;
      }
      const catatan = String(req.body?.catatan ?? '').trim().slice(0, 200);
      const backupPayload = await withSpreadsheetLock(req.spreadsheetId!, async () => {
        const snapshot = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        const sheetsData: Record<string, string[][]> = {};
        let totalRecord = 0;
        for (const s of snapshot.meta.sheets) {
          const rows = snapshot.valuesBySheet.get(s.title) ?? [];
          sheetsData[s.title] = rows;
          totalRecord += Math.max(0, rows.length - 1);
        }
        const idBackup = generateUniqueId('BKP');
        const now = formatTimestamp();
        await ensureSheetWithHeaders(req.spreadsheetId!, req.googleToken!, SUPPORTING_SHEETS.BACKUP_LOG, SHEET_HEADERS[SUPPORTING_SHEETS.BACKUP_LOG]);
        const fresh = await loadSnapshot(req.spreadsheetId!, req.googleToken!, true);
        await appendSupportingRow(req.spreadsheetId!, req.googleToken!, fresh, SUPPORTING_SHEETS.BACKUP_LOG, [
          idBackup, now, req.currentUser!.username, String(snapshot.meta.sheets.length), String(totalRecord), 'JSON_FULL', catatan || 'Backup manual aplikasi', 'Berhasil',
        ]);
        await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'BACKUP', 'BACKUP_LOG', `Membuat backup ${idBackup} (${snapshot.meta.sheets.length} sheet, ${totalRecord} baris).`);
        invalidateCache(req.spreadsheetId!);
        return {
          version: '1.0',
          idBackup,
          createdAt: now,
          createdBy: req.currentUser!.username,
          spreadsheetTitle: snapshot.meta.title,
          sheets: sheetsData,
        };
      });

      res.json({ backup: backupPayload });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/backup/restore', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (!req.permissions!.canBackupRestore) {
        res.status(403).json({ error: 'Hanya Super Admin yang dapat memulihkan backup.' });
        return;
      }
      const schema = z.object({
        sheets: z.record(z.string(), z.array(z.array(z.unknown()))),
        selectedSheets: z.array(z.string()).optional(),
      });
      const body = schema.parse(req.body);
      const protectedByDefault = new Set<string>([CORE_SHEETS.DASHBOARD, CORE_SHEETS.INPUT_DATA_ANGGOTA, CORE_SHEETS.LOG_AKTIVITAS]);
      const targets = (body.selectedSheets && body.selectedSheets.length > 0)
        ? body.selectedSheets
        : Object.keys(body.sheets).filter((s) => !protectedByDefault.has(s.toUpperCase()));

      let restoredSheets = 0;
      let restoredRows = 0;

      await withSpreadsheetLock(req.spreadsheetId!, async () => {
        for (const sheetName of targets) {
          if (!sheetName || sheetName.length > 100 || sheetName.startsWith('__') || sheetName === 'constructor' || sheetName === 'prototype') continue;
          if (sheetName.toUpperCase() === CORE_SHEETS.LOG_AKTIVITAS) continue; // Keep logs immutable
          if (!Object.prototype.hasOwnProperty.call(body.sheets, sheetName)) continue;
          const rows = body.sheets[sheetName];
          if (!Array.isArray(rows) || rows.length === 0) continue;
          const normalizedKey = sheetName.toUpperCase();
          const headers = Object.prototype.hasOwnProperty.call(SHEET_HEADERS, normalizedKey)
            ? SHEET_HEADERS[normalizedKey]
            : rows[0].map((c) => String(c ?? ''));
          const { actualTitle } = await ensureSheetWithHeaders(req.spreadsheetId!, req.googleToken!, sheetName, headers);
          await clearRange(req.spreadsheetId!, req.googleToken!, `${quoteSheetName(actualTitle)}!A1:AZ5000`);
          await writeRangeRaw(req.spreadsheetId!, req.googleToken!, `${quoteSheetName(actualTitle)}!A1`, rows);
          restoredSheets++;
          restoredRows += rows.length;
        }
        await appendActivityLog(req.spreadsheetId!, req.googleToken!, req.currentUser!.username, 'RESTORE', 'BACKUP_LOG', `Memulihkan ${restoredSheets} sheet (${restoredRows} baris) dari cadangan.`);
        invalidateCache(req.spreadsheetId!);
      });

      res.json({ restoredSheets, restoredRows });
    } catch (err) {
      handleError(res, err);
    }
  });

  // Serve Google Apps Script source for viewer/download in Settings
  router.get('/apps-script', requireAuth, (_req, res) => {
    try {
      const filePath = path.resolve(process.cwd(), 'google-apps-script', 'Code.gs');
      const code = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '// File google-apps-script/Code.gs tidak ditemukan.';
      res.json({ filename: 'Code.gs', code });
    } catch (err) {
      handleError(res, err);
    }
  });
}
