// Shared election schema, 12-role RBAC permissions, exact validation limits, and pure helpers.
// Kept strictly compatible with Node 22 native TypeScript stripping (no enums, no parameter properties).

import { OFFICIAL_VILLAGES } from './schema.ts';

export const CURRENT_ELECTION_SCHEMA_VERSION = '2026.12.v1';
export const BOOTSTRAP_ADMIN_EMAIL = 'indo.betta.world@gmail.com';
export const NATIONAL_SCOPE_CODE = 'NASIONAL';

export const ELECTION_ROLES = [
  'SUPER ADMINISTRATOR',
  'ADMINISTRATOR PARTAI',
  'KETUA BAPILU',
  'ADMIN BAPILU',
  'KOORDINATOR SAKSI',
  'ADMIN KABUPATEN',
  'ADMIN KECAMATAN',
  'KOORDINATOR DESA',
  'SAKSI TPS',
  'VERIFIKATOR',
  'AUDITOR',
  'PIMPINAN HANYA-BACA',
] as const;

export type ElectionRole = (typeof ELECTION_ROLES)[number];

export const ELECTION_ROLE_DESCRIPTIONS: Record<ElectionRole, string> = {
  'SUPER ADMINISTRATOR': 'Akses penuh seluruh modul pemilu, manajemen 12 role, skema, backup, dan audit.',
  'ADMINISTRATOR PARTAI': 'Kelola pengguna pemilu, undangan akses, master data pemilu, dan audit.',
  'KETUA BAPILU': 'Kelola master pemilu, target, strategi, dan lihat log audit pemilu.',
  'ADMIN BAPILU': 'Kelola periode pemilu, wilayah, dapil, TPS, partai, dan daftar caleg.',
  'KOORDINATOR SAKSI': 'Kelola koordinasi dan penempatan saksi sesuai cakupan wilayah (aktif penuh di Gelombang 3).',
  'ADMIN KABUPATEN': 'Kelola master wilayah, dapil, dan TPS pada tingkat Kabupaten/Kota yang ditugaskan.',
  'ADMIN KECAMATAN': 'Kelola master wilayah desa dan TPS pada tingkat Kecamatan yang ditugaskan.',
  'KOORDINATOR DESA': 'Pantau data TPS dan koordinasi saksi tingkat Desa/Kelurahan yang ditugaskan.',
  'SAKSI TPS': 'Akses khusus TPS penugasan (pelaporan & input suara aktif di Gelombang 3).',
  'VERIFIKATOR': 'Verifikasi data & dokumen TPS sesuai wilayah (aktif penuh di Gelombang 4).',
  'AUDITOR': 'Akses baca penuh untuk audit data pemilu dan log aktivitas tanpa izin ubah.',
  'PIMPINAN HANYA-BACA': 'Akses baca ringkasan dan master data pemilu sesuai wilayah tanpa izin ubah.',
};

export const SCOPE_LEVELS = [
  'NASIONAL',
  'PROVINSI',
  'KAB_KOTA',
  'DAPIL',
  'KECAMATAN',
  'DESA',
  'TPS',
] as const;

export type ScopeLevel = (typeof SCOPE_LEVELS)[number];

export const SCOPE_LEVEL_LABELS: Record<ScopeLevel, string> = {
  NASIONAL: 'Nasional (Semua Wilayah)',
  PROVINSI: 'Provinsi',
  KAB_KOTA: 'Kabupaten / Kota',
  DAPIL: 'Daerah Pemilihan (Dapil)',
  KECAMATAN: 'Kecamatan',
  DESA: 'Desa / Kelurahan',
  TPS: 'TPS Tunggal',
};

export const REGION_LEVELS = [
  'NEGARA',
  'PROVINSI',
  'KAB_KOTA',
  'KECAMATAN',
  'DESA',
] as const;

export type RegionLevel = (typeof REGION_LEVELS)[number];

export const REGION_LEVEL_LABELS: Record<RegionLevel, string> = {
  NEGARA: 'Negara',
  PROVINSI: 'Provinsi',
  KAB_KOTA: 'Kabupaten / Kota',
  KECAMATAN: 'Kecamatan',
  DESA: 'Desa / Kelurahan',
};

export const REGION_PARENT_LEVEL: Record<RegionLevel, RegionLevel | null> = {
  NEGARA: null,
  PROVINSI: 'NEGARA',
  KAB_KOTA: 'PROVINSI',
  KECAMATAN: 'KAB_KOTA',
  DESA: 'KECAMATAN',
};

export const ELECTION_TYPES = [
  'DPR_RI',
  'DPRD_PROV',
  'DPRD_KAB_KOTA',
] as const;

export type ElectionType = (typeof ELECTION_TYPES)[number];

export const ELECTION_TYPE_LABELS: Record<ElectionType, string> = {
  DPR_RI: 'DPR RI',
  DPRD_PROV: 'DPRD Provinsi',
  DPRD_KAB_KOTA: 'DPRD Kab/Kota',
};

export const PERIOD_STATUSES = ['Draf', 'Aktif', 'Arsip'] as const;
export type PeriodStatus = (typeof PERIOD_STATUSES)[number];

export const ACTIVE_STATUSES = ['Aktif', 'Nonaktif'] as const;
export type ActiveStatus = (typeof ACTIVE_STATUSES)[number];

export const INVITE_STATUSES = ['Menunggu', 'Diterima', 'Dicabut'] as const;
export type InviteStatus = (typeof INVITE_STATUSES)[number];

export const MIGRATION_STATUSES = ['Terpasang', 'Dirollback'] as const;
export type MigrationStatus = (typeof MIGRATION_STATUSES)[number];

export const AUDIT_MODULES = [
  'AKSES',
  'PERIODE',
  'WILAYAH',
  'DAPIL',
  'TPS',
  'PARTAI',
  'CALEG',
  'SKEMA',
  'BACKUP',
] as const;

export type AuditModule = (typeof AUDIT_MODULES)[number];

// Exact limits & patterns synchronized verbatim with firebase-blueprint.json and firestore.rules.
export const ELECTION_LIMITS = {
  ID_PATTERN: '^[a-zA-Z0-9_\\-]+$',
  CODE_PATTERN: '^[A-Za-z0-9_.\\-]+$',
  HEX_COLOR_PATTERN: '^#[0-9A-Fa-f]{6}$',
  DATE_PATTERN: '^(\\d{4}-\\d{2}-\\d{2})?$',
  EMAIL_PATTERN: '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$',
  MAX_ID: 128,
  MAX_CODE: 64,
  MAX_NAME: 160,
  MAX_SHORT: 80,
  MAX_EMAIL: 200,
  MAX_NOTES: 600,
  MAX_ADDRESS: 300,
  MAX_SUMMARY: 500,
  MAX_ANCESTOR_CODES: 12,
  MAX_WILAYAH_CODES: 100,
  MAX_ELECTION_TYPES: 3,
  MIN_YEAR: 1999,
  MAX_YEAR: 2100,
  MAX_KURSI: 50,
  MAX_TPS_NO: 9999,
  MAX_VOTERS_BUCKET: 10000,
  MAX_VOTERS_TOTAL: 30000,
  MAX_WITNESSES_PER_TPS: 10,
  MAX_NOMOR_URUT: 99,
  MAX_SIMO_MEMBER_ID: 50,
} as const;

const RE_ID = new RegExp(ELECTION_LIMITS.ID_PATTERN);
const RE_CODE = new RegExp(ELECTION_LIMITS.CODE_PATTERN);
const RE_HEX_COLOR = new RegExp(ELECTION_LIMITS.HEX_COLOR_PATTERN);
const RE_DATE = new RegExp(ELECTION_LIMITS.DATE_PATTERN);
const RE_EMAIL = new RegExp(ELECTION_LIMITS.EMAIL_PATTERN);

export interface SchemaMigrationDoc {
  id: string;
  version: string;
  name: string;
  description: string;
  status: MigrationStatus;
  appliedByUid: string;
  appliedByEmail: string;
  rollbackNotes: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ElectionUserDoc {
  id: string;
  uid: string;
  email: string;
  emailLower: string;
  namaLengkap: string;
  role: ElectionRole;
  scopeLevel: ScopeLevel;
  scopeCode: string;
  scopeName: string;
  tpsId: string;
  status: ActiveStatus;
  inviteId: string;
  updatedByUid: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ElectionInviteDoc {
  id: string;
  email: string;
  emailLower: string;
  namaLengkap: string;
  role: ElectionRole;
  scopeLevel: ScopeLevel;
  scopeCode: string;
  scopeName: string;
  tpsId: string;
  status: InviteStatus;
  invitedByUid: string;
  invitedByEmail: string;
  claimedByUid: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ElectionPeriodDoc {
  id: string;
  kode: string;
  nama: string;
  tahun: number;
  status: PeriodStatus;
  jenisPemilihan: ElectionType[];
  tanggalPemungutan: string;
  catatan: string;
  createdByUid: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface RegionDoc {
  id: string;
  electionPeriodId: string;
  kode: string;
  nama: string;
  level: RegionLevel;
  parentCode: string;
  parentName: string;
  ancestorCodes: string[];
  kodeDesaSimo: string;
  catatan: string;
  createdByUid: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface DapilDoc {
  id: string;
  electionPeriodId: string;
  kode: string;
  nama: string;
  jenisPemilihan: ElectionType;
  jumlahKursi: number;
  wilayahCodes: string[];
  wilayahRingkas: string;
  ancestorCodes: string[];
  catatan: string;
  createdByUid: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface TpsDoc {
  id: string;
  electionPeriodId: string;
  kode: string;
  nomorTps: number;
  namaTps: string;
  negaraCode: string;
  provinsiCode: string;
  provinsiNama: string;
  kabKotaCode: string;
  kabKotaNama: string;
  kecamatanCode: string;
  kecamatanNama: string;
  desaCode: string;
  desaNama: string;
  dapilId: string;
  dapilCode: string;
  dapilNama: string;
  dpt: number;
  dptb: number;
  dpk: number;
  totalPemilih: number;
  jumlahSaksiDibutuhkan: number;
  alamat: string;
  status: ActiveStatus;
  ancestorCodes: string[];
  createdByUid: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface PartyDoc {
  id: string;
  electionPeriodId: string;
  nomorUrut: number;
  kode: string;
  nama: string;
  warnaHex: string;
  isPartaiUtama: boolean;
  status: ActiveStatus;
  createdByUid: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface CandidateDoc {
  id: string;
  electionPeriodId: string;
  jenisPemilihan: ElectionType;
  dapilId: string;
  dapilNama: string;
  partyId: string;
  partyKode: string;
  nomorUrut: number;
  namaLengkap: string;
  jenisKelamin: 'Laki-laki' | 'Perempuan' | '';
  idAnggotaSimo: string;
  status: ActiveStatus;
  createdByUid: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ElectionAuditLogDoc {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  modul: AuditModule;
  aksi: string;
  targetId: string;
  ringkasan: string;
  electionPeriodId: string;
  createdAt?: string;
}

export interface ElectionPermissions {
  isActive: boolean;
  isAdmin: boolean;
  isNational: boolean;
  canViewMasterPemilu: boolean;
  canManagePeriods: boolean;
  canManageRegions: boolean;
  canManageDapils: boolean;
  canManageTps: boolean;
  canManageParties: boolean;
  canManageCandidates: boolean;
  canManageElectionUsers: boolean;
  canViewAuditLogs: boolean;
  canManageMigrations: boolean;
  canExportBackup: boolean;
  scopeLevel: ScopeLevel;
  scopeCode: string;
  scopeName: string;
}

export function isBootstrapAdminEmail(email: string | null | undefined): boolean {
  return String(email ?? '').trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL;
}

export function isElectionAdminRole(role: string | null | undefined): boolean {
  return role === 'SUPER ADMINISTRATOR' || role === 'ADMINISTRATOR PARTAI';
}

export function hasNationalScope(profile: ElectionUserDoc | null | undefined): boolean {
  if (!profile) return false;
  return (
    isElectionAdminRole(profile.role) ||
    (profile.scopeLevel === 'NASIONAL' && profile.scopeCode === NATIONAL_SCOPE_CODE)
  );
}

export function getElectionPermissions(profile: ElectionUserDoc | null | undefined): ElectionPermissions {
  const empty: ElectionPermissions = {
    isActive: false,
    isAdmin: false,
    isNational: false,
    canViewMasterPemilu: false,
    canManagePeriods: false,
    canManageRegions: false,
    canManageDapils: false,
    canManageTps: false,
    canManageParties: false,
    canManageCandidates: false,
    canManageElectionUsers: false,
    canViewAuditLogs: false,
    canManageMigrations: false,
    canExportBackup: false,
    scopeLevel: 'TPS',
    scopeCode: '',
    scopeName: '',
  };
  if (!profile || profile.status !== 'Aktif') return empty;

  const role = profile.role;
  const isAdmin = isElectionAdminRole(role);
  const isBapiluMgr = isAdmin || role === 'KETUA BAPILU' || role === 'ADMIN BAPILU';
  const isRegionalAdmin = role === 'ADMIN KABUPATEN' || role === 'ADMIN KECAMATAN';
  const isNational = hasNationalScope(profile);

  return {
    isActive: true,
    isAdmin,
    isNational,
    canViewMasterPemilu: true,
    canManagePeriods: isBapiluMgr,
    canManageRegions: isBapiluMgr || isRegionalAdmin,
    canManageDapils: isBapiluMgr || role === 'ADMIN KABUPATEN',
    canManageTps: isBapiluMgr || isRegionalAdmin,
    canManageParties: isBapiluMgr,
    canManageCandidates: isBapiluMgr || role === 'ADMIN KABUPATEN',
    canManageElectionUsers: isAdmin,
    canViewAuditLogs: isAdmin || role === 'AUDITOR' || role === 'KETUA BAPILU',
    canManageMigrations: isAdmin,
    canExportBackup: isAdmin || role === 'AUDITOR',
    scopeLevel: profile.scopeLevel,
    scopeCode: profile.scopeCode,
    scopeName: profile.scopeName,
  };
}

export function cleanText(val: unknown, maxLen: number): string {
  return String(val ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function normalizeElectionCode(val: unknown, maxLen = ELECTION_LIMITS.MAX_CODE): string {
  return String(val ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '-')
    .replace(/[^A-Z0-9_.\-]/g, '')
    .slice(0, maxLen);
}

export function slugifyDocId(...parts: Array<string | number>): string {
  const joined = parts
    .map((p) =>
      String(p ?? '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_\-]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, ''),
    )
    .filter(Boolean)
    .join('__');
  const safe = joined.slice(0, 120).replace(/^-|-$/g, '');
  return safe || `DOC-${Date.now()}`;
}

export function buildAncestorCodes(codes: string[]): string[] {
  const out: string[] = [NATIONAL_SCOPE_CODE];
  const seen = new Set<string>([NATIONAL_SCOPE_CODE]);
  for (const raw of codes) {
    const c = cleanText(raw, ELECTION_LIMITS.MAX_CODE);
    if (c && !seen.has(c) && out.length < ELECTION_LIMITS.MAX_ANCESTOR_CODES) {
      seen.add(c);
      out.push(c);
    }
  }
  return out;
}

export function formatTpsName(nomorTps: number, desaNama?: string): string {
  const padded = String(Math.max(1, Math.trunc(nomorTps))).padStart(3, '0');
  return desaNama ? `TPS ${padded} · ${desaNama}` : `TPS ${padded}`;
}

export function parseNonNegInt(val: unknown, fallback = 0): number {
  const cleaned = String(val ?? '').replace(/[.,\s]/g, '');
  if (!cleaned) return fallback;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.trunc(n);
}

export function formatElectionScopeBadge(
  scopeLevel: ScopeLevel | string,
  scopeName: string,
  scopeCode: string,
): string {
  const lvl = SCOPE_LEVEL_LABELS[scopeLevel as ScopeLevel] ?? scopeLevel;
  if (scopeLevel === 'NASIONAL') return 'Nasional';
  return scopeName ? `${lvl} · ${scopeName}` : `${lvl} · ${scopeCode}`;
}

// Pure validation helpers mirroring firestore.rules verbatim.
export function isValidDocId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    id.length >= 1 &&
    id.length <= ELECTION_LIMITS.MAX_ID &&
    RE_ID.test(id)
  );
}

export function isValidElectionCode(code: unknown): code is string {
  return (
    typeof code === 'string' &&
    code.length >= 1 &&
    code.length <= ELECTION_LIMITS.MAX_CODE &&
    RE_CODE.test(code)
  );
}

export function isValidEmailAddress(email: unknown): email is string {
  return (
    typeof email === 'string' &&
    email.length >= 5 &&
    email.length <= ELECTION_LIMITS.MAX_EMAIL &&
    RE_EMAIL.test(email)
  );
}

export function isValidHexColor(color: unknown): color is string {
  return typeof color === 'string' && RE_HEX_COLOR.test(color);
}

export function isValidIsoDateOrEmpty(dateStr: unknown): dateStr is string {
  return typeof dateStr === 'string' && RE_DATE.test(dateStr);
}

function checkIntRange(val: unknown, min: number, max: number): boolean {
  return typeof val === 'number' && Number.isInteger(val) && val >= min && val <= max;
}

function checkKeys(obj: Record<string, unknown>, required: readonly string[], allowed: readonly string[]): string | null {
  const allowedSet = new Set(allowed);
  const keys = Object.keys(obj);
  for (const k of keys) {
    if (!allowedSet.has(k)) return `Field tidak diizinkan: ${k}`;
  }
  for (const req of required) {
    if (!(req in obj)) return `Field wajib tidak ada: ${req}`;
  }
  return null;
}

export const PERIOD_ALLOWED_KEYS = [
  'kode',
  'nama',
  'tahun',
  'status',
  'jenisPemilihan',
  'tanggalPemungutan',
  'catatan',
  'createdByUid',
  'createdAt',
  'updatedAt',
] as const;

export function validatePeriodPayload(data: Record<string, unknown>): string | null {
  const keyErr = checkKeys(data, PERIOD_ALLOWED_KEYS.filter((k) => k !== 'createdAt' && k !== 'updatedAt'), PERIOD_ALLOWED_KEYS);
  if (keyErr) return keyErr;
  if (!isValidElectionCode(data.kode)) return 'Kode periode tidak valid (gunakan huruf, angka, -, _, .).';
  if (typeof data.nama !== 'string' || data.nama.length < 3 || data.nama.length > ELECTION_LIMITS.MAX_NAME) {
    return 'Nama periode harus 3–160 karakter.';
  }
  if (!checkIntRange(data.tahun, ELECTION_LIMITS.MIN_YEAR, ELECTION_LIMITS.MAX_YEAR)) {
    return `Tahun pemilu harus antara ${ELECTION_LIMITS.MIN_YEAR}–${ELECTION_LIMITS.MAX_YEAR}.`;
  }
  if (!PERIOD_STATUSES.includes(data.status as PeriodStatus)) return 'Status periode tidak valid.';
  if (
    !Array.isArray(data.jenisPemilihan) ||
    data.jenisPemilihan.length < 1 ||
    data.jenisPemilihan.length > ELECTION_LIMITS.MAX_ELECTION_TYPES ||
    !data.jenisPemilihan.every((t) => ELECTION_TYPES.includes(t as ElectionType))
  ) {
    return 'Pilih minimal 1 dan maksimal 3 jenis pemilihan yang valid.';
  }
  if (!isValidIsoDateOrEmpty(data.tanggalPemungutan)) return 'Format tanggal pemungutan harus YYYY-MM-DD.';
  if (typeof data.catatan !== 'string' || data.catatan.length > ELECTION_LIMITS.MAX_NOTES) {
    return 'Catatan maksimal 600 karakter.';
  }
  if (!isValidDocId(data.createdByUid)) return 'ID pembuat tidak valid.';
  return null;
}

export const REGION_ALLOWED_KEYS = [
  'electionPeriodId',
  'kode',
  'nama',
  'level',
  'parentCode',
  'parentName',
  'ancestorCodes',
  'kodeDesaSimo',
  'catatan',
  'createdByUid',
  'createdAt',
  'updatedAt',
] as const;

export function validateRegionPayload(data: Record<string, unknown>): string | null {
  const keyErr = checkKeys(data, REGION_ALLOWED_KEYS.filter((k) => k !== 'createdAt' && k !== 'updatedAt'), REGION_ALLOWED_KEYS);
  if (keyErr) return keyErr;
  if (!isValidDocId(data.electionPeriodId)) return 'ID periode tidak valid.';
  if (!isValidElectionCode(data.kode)) return 'Kode wilayah tidak valid.';
  if (typeof data.nama !== 'string' || data.nama.length < 2 || data.nama.length > ELECTION_LIMITS.MAX_NAME) {
    return 'Nama wilayah harus 2–160 karakter.';
  }
  if (!REGION_LEVELS.includes(data.level as RegionLevel)) return 'Tingkat wilayah tidak valid.';
  if (typeof data.parentCode !== 'string' || data.parentCode.length > ELECTION_LIMITS.MAX_CODE) {
    return 'Kode induk tidak valid.';
  }
  if (data.parentCode && !RE_CODE.test(data.parentCode)) return 'Format kode induk tidak valid.';
  if (data.level === 'NEGARA' && data.parentCode !== '') return 'Tingkat Negara tidak boleh memiliki induk.';
  if (data.level !== 'NEGARA' && !data.parentCode) return 'Wilayah selain Negara wajib memiliki kode induk.';
  if (typeof data.parentName !== 'string' || data.parentName.length > ELECTION_LIMITS.MAX_NAME) {
    return 'Nama induk maksimal 160 karakter.';
  }
  if (
    !Array.isArray(data.ancestorCodes) ||
    data.ancestorCodes.length < 1 ||
    data.ancestorCodes.length > ELECTION_LIMITS.MAX_ANCESTOR_CODES ||
    data.ancestorCodes[0] !== NATIONAL_SCOPE_CODE ||
    !data.ancestorCodes.every((c) => typeof c === 'string' && c.length >= 1 && c.length <= ELECTION_LIMITS.MAX_CODE)
  ) {
    return 'Struktur hierarki wilayah (ancestorCodes) tidak valid.';
  }
  if (typeof data.kodeDesaSimo !== 'string' || data.kodeDesaSimo.length > 20) return 'Kode desa SIMO maksimal 20 karakter.';
  if (typeof data.catatan !== 'string' || data.catatan.length > ELECTION_LIMITS.MAX_NOTES) return 'Catatan maksimal 600 karakter.';
  if (!isValidDocId(data.createdByUid)) return 'ID pembuat tidak valid.';
  return null;
}

export const DAPIL_ALLOWED_KEYS = [
  'electionPeriodId',
  'kode',
  'nama',
  'jenisPemilihan',
  'jumlahKursi',
  'wilayahCodes',
  'wilayahRingkas',
  'ancestorCodes',
  'catatan',
  'createdByUid',
  'createdAt',
  'updatedAt',
] as const;

export function validateDapilPayload(data: Record<string, unknown>): string | null {
  const keyErr = checkKeys(data, DAPIL_ALLOWED_KEYS.filter((k) => k !== 'createdAt' && k !== 'updatedAt'), DAPIL_ALLOWED_KEYS);
  if (keyErr) return keyErr;
  if (!isValidDocId(data.electionPeriodId)) return 'ID periode tidak valid.';
  if (!isValidElectionCode(data.kode)) return 'Kode dapil tidak valid.';
  if (typeof data.nama !== 'string' || data.nama.length < 2 || data.nama.length > ELECTION_LIMITS.MAX_NAME) {
    return 'Nama dapil harus 2–160 karakter.';
  }
  if (!ELECTION_TYPES.includes(data.jenisPemilihan as ElectionType)) return 'Jenis pemilihan tidak valid.';
  if (!checkIntRange(data.jumlahKursi, 1, ELECTION_LIMITS.MAX_KURSI)) {
    return `Jumlah kursi harus 1–${ELECTION_LIMITS.MAX_KURSI}.`;
  }
  if (
    !Array.isArray(data.wilayahCodes) ||
    data.wilayahCodes.length > ELECTION_LIMITS.MAX_WILAYAH_CODES ||
    !data.wilayahCodes.every((c) => typeof c === 'string' && c.length >= 1 && c.length <= ELECTION_LIMITS.MAX_CODE)
  ) {
    return 'Daftar kode wilayah cakupan tidak valid (maks. 100).';
  }
  if (typeof data.wilayahRingkas !== 'string' || data.wilayahRingkas.length > ELECTION_LIMITS.MAX_ADDRESS) {
    return 'Ringkasan wilayah maksimal 300 karakter.';
  }
  if (
    !Array.isArray(data.ancestorCodes) ||
    data.ancestorCodes.length < 1 ||
    data.ancestorCodes.length > ELECTION_LIMITS.MAX_ANCESTOR_CODES ||
    data.ancestorCodes[0] !== NATIONAL_SCOPE_CODE
  ) {
    return 'Struktur hierarki dapil tidak valid.';
  }
  if (typeof data.catatan !== 'string' || data.catatan.length > ELECTION_LIMITS.MAX_NOTES) return 'Catatan maksimal 600 karakter.';
  if (!isValidDocId(data.createdByUid)) return 'ID pembuat tidak valid.';
  return null;
}

export const TPS_ALLOWED_KEYS = [
  'electionPeriodId',
  'kode',
  'nomorTps',
  'namaTps',
  'negaraCode',
  'provinsiCode',
  'provinsiNama',
  'kabKotaCode',
  'kabKotaNama',
  'kecamatanCode',
  'kecamatanNama',
  'desaCode',
  'desaNama',
  'dapilId',
  'dapilCode',
  'dapilNama',
  'dpt',
  'dptb',
  'dpk',
  'totalPemilih',
  'jumlahSaksiDibutuhkan',
  'alamat',
  'status',
  'ancestorCodes',
  'createdByUid',
  'createdAt',
  'updatedAt',
] as const;

export function validateTpsPayload(data: Record<string, unknown>): string | null {
  const keyErr = checkKeys(data, TPS_ALLOWED_KEYS.filter((k) => k !== 'createdAt' && k !== 'updatedAt'), TPS_ALLOWED_KEYS);
  if (keyErr) return keyErr;
  if (!isValidDocId(data.electionPeriodId)) return 'ID periode tidak valid.';
  if (!isValidElectionCode(data.kode)) return 'Kode TPS tidak valid.';
  if (!checkIntRange(data.nomorTps, 1, ELECTION_LIMITS.MAX_TPS_NO)) {
    return `Nomor TPS harus 1–${ELECTION_LIMITS.MAX_TPS_NO}.`;
  }
  if (typeof data.namaTps !== 'string' || data.namaTps.length < 2 || data.namaTps.length > ELECTION_LIMITS.MAX_NAME) {
    return 'Nama TPS harus 2–160 karakter.';
  }
  if (!isValidElectionCode(data.desaCode)) return 'Kode desa/kelurahan wajib valid.';
  if (typeof data.desaNama !== 'string' || data.desaNama.length < 1 || data.desaNama.length > ELECTION_LIMITS.MAX_NAME) {
    return 'Nama desa/kelurahan wajib diisi.';
  }
  if (!checkIntRange(data.dpt, 0, ELECTION_LIMITS.MAX_VOTERS_BUCKET)) return 'Jumlah DPT harus 0–10.000.';
  if (!checkIntRange(data.dptb, 0, ELECTION_LIMITS.MAX_VOTERS_BUCKET)) return 'Jumlah DPTb harus 0–10.000.';
  if (!checkIntRange(data.dpk, 0, ELECTION_LIMITS.MAX_VOTERS_BUCKET)) return 'Jumlah DPK harus 0–10.000.';
  if (!checkIntRange(data.totalPemilih, 0, ELECTION_LIMITS.MAX_VOTERS_TOTAL)) return 'Total pemilih tidak valid.';
  if (data.totalPemilih !== (data.dpt as number) + (data.dptb as number) + (data.dpk as number)) {
    return 'Total pemilih harus sama dengan DPT + DPTb + DPK.';
  }
  if (!checkIntRange(data.jumlahSaksiDibutuhkan, 1, ELECTION_LIMITS.MAX_WITNESSES_PER_TPS)) {
    return 'Jumlah saksi dibutuhkan harus 1–10.';
  }
  if (!ACTIVE_STATUSES.includes(data.status as ActiveStatus)) return 'Status TPS tidak valid.';
  if (
    !Array.isArray(data.ancestorCodes) ||
    data.ancestorCodes.length < 1 ||
    data.ancestorCodes.length > ELECTION_LIMITS.MAX_ANCESTOR_CODES ||
    data.ancestorCodes[0] !== NATIONAL_SCOPE_CODE
  ) {
    return 'Struktur hierarki TPS tidak valid.';
  }
  if (typeof data.alamat !== 'string' || data.alamat.length > ELECTION_LIMITS.MAX_ADDRESS) return 'Alamat maksimal 300 karakter.';
  if (!isValidDocId(data.createdByUid)) return 'ID pembuat tidak valid.';
  return null;
}

export const PARTY_ALLOWED_KEYS = [
  'electionPeriodId',
  'nomorUrut',
  'kode',
  'nama',
  'warnaHex',
  'isPartaiUtama',
  'status',
  'createdByUid',
  'createdAt',
  'updatedAt',
] as const;

export function validatePartyPayload(data: Record<string, unknown>): string | null {
  const keyErr = checkKeys(data, PARTY_ALLOWED_KEYS.filter((k) => k !== 'createdAt' && k !== 'updatedAt'), PARTY_ALLOWED_KEYS);
  if (keyErr) return keyErr;
  if (!isValidDocId(data.electionPeriodId)) return 'ID periode tidak valid.';
  if (!checkIntRange(data.nomorUrut, 1, ELECTION_LIMITS.MAX_NOMOR_URUT)) return 'Nomor urut partai harus 1–99.';
  if (!isValidElectionCode(data.kode)) return 'Kode partai tidak valid.';
  if (typeof data.nama !== 'string' || data.nama.length < 2 || data.nama.length > ELECTION_LIMITS.MAX_NAME) {
    return 'Nama partai harus 2–160 karakter.';
  }
  if (!isValidHexColor(data.warnaHex)) return 'Warna partai harus format hex (#RRGGBB).';
  if (typeof data.isPartaiUtama !== 'boolean') return 'Penanda partai utama harus boolean.';
  if (!ACTIVE_STATUSES.includes(data.status as ActiveStatus)) return 'Status partai tidak valid.';
  if (!isValidDocId(data.createdByUid)) return 'ID pembuat tidak valid.';
  return null;
}

export const CANDIDATE_ALLOWED_KEYS = [
  'electionPeriodId',
  'jenisPemilihan',
  'dapilId',
  'dapilNama',
  'partyId',
  'partyKode',
  'nomorUrut',
  'namaLengkap',
  'jenisKelamin',
  'idAnggotaSimo',
  'status',
  'createdByUid',
  'createdAt',
  'updatedAt',
] as const;

export function validateCandidatePayload(data: Record<string, unknown>): string | null {
  const keyErr = checkKeys(data, CANDIDATE_ALLOWED_KEYS.filter((k) => k !== 'createdAt' && k !== 'updatedAt'), CANDIDATE_ALLOWED_KEYS);
  if (keyErr) return keyErr;
  if (!isValidDocId(data.electionPeriodId)) return 'ID periode tidak valid.';
  if (!ELECTION_TYPES.includes(data.jenisPemilihan as ElectionType)) return 'Jenis pemilihan tidak valid.';
  if (!isValidDocId(data.dapilId)) return 'Dapil wajib dipilih.';
  if (!isValidDocId(data.partyId)) return 'Partai wajib dipilih.';
  if (!checkIntRange(data.nomorUrut, 1, ELECTION_LIMITS.MAX_NOMOR_URUT)) return 'Nomor urut caleg harus 1–99.';
  if (typeof data.namaLengkap !== 'string' || data.namaLengkap.length < 2 || data.namaLengkap.length > ELECTION_LIMITS.MAX_NAME) {
    return 'Nama caleg harus 2–160 karakter.';
  }
  if (!['Laki-laki', 'Perempuan', ''].includes(String(data.jenisKelamin ?? ''))) return 'Jenis kelamin tidak valid.';
  if (typeof data.idAnggotaSimo !== 'string' || data.idAnggotaSimo.length > ELECTION_LIMITS.MAX_SIMO_MEMBER_ID) {
    return 'ID Anggota SIMO maksimal 50 karakter.';
  }
  if (!ACTIVE_STATUSES.includes(data.status as ActiveStatus)) return 'Status caleg tidak valid.';
  if (!isValidDocId(data.createdByUid)) return 'ID pembuat tidak valid.';
  return null;
}

export const INVITE_ALLOWED_KEYS = [
  'email',
  'emailLower',
  'namaLengkap',
  'role',
  'scopeLevel',
  'scopeCode',
  'scopeName',
  'tpsId',
  'status',
  'invitedByUid',
  'invitedByEmail',
  'claimedByUid',
  'createdAt',
  'updatedAt',
] as const;

export function validateInvitePayload(data: Record<string, unknown>): string | null {
  const keyErr = checkKeys(data, INVITE_ALLOWED_KEYS.filter((k) => k !== 'createdAt' && k !== 'updatedAt'), INVITE_ALLOWED_KEYS);
  if (keyErr) return keyErr;
  if (!isValidEmailAddress(data.email)) return 'Alamat email Google tidak valid.';
  if (typeof data.emailLower !== 'string' || data.emailLower !== (data.email as string).toLowerCase()) {
    return 'emailLower harus sama dengan email huruf kecil.';
  }
  if (typeof data.namaLengkap !== 'string' || data.namaLengkap.length < 2 || data.namaLengkap.length > ELECTION_LIMITS.MAX_NAME) {
    return 'Nama lengkap harus 2–160 karakter.';
  }
  if (!ELECTION_ROLES.includes(data.role as ElectionRole)) return 'Role pemilu tidak valid.';
  if (!SCOPE_LEVELS.includes(data.scopeLevel as ScopeLevel)) return 'Tingkat cakupan wilayah tidak valid.';
  if (!isValidElectionCode(data.scopeCode)) return 'Kode cakupan wilayah tidak valid.';
  if (typeof data.scopeName !== 'string' || data.scopeName.length < 1 || data.scopeName.length > ELECTION_LIMITS.MAX_NAME) {
    return 'Nama cakupan wilayah wajib diisi.';
  }
  if (typeof data.tpsId !== 'string' || data.tpsId.length > ELECTION_LIMITS.MAX_ID) return 'ID TPS tidak valid.';
  if (!INVITE_STATUSES.includes(data.status as InviteStatus)) return 'Status undangan tidak valid.';
  if (!isValidDocId(data.invitedByUid)) return 'ID pengundang tidak valid.';
  if (!isValidEmailAddress(data.invitedByEmail)) return 'Email pengundang tidak valid.';
  if (typeof data.claimedByUid !== 'string' || data.claimedByUid.length > ELECTION_LIMITS.MAX_ID) return 'ID penerima tidak valid.';
  return null;
}

export const USER_ALLOWED_KEYS = [
  'uid',
  'email',
  'emailLower',
  'namaLengkap',
  'role',
  'scopeLevel',
  'scopeCode',
  'scopeName',
  'tpsId',
  'status',
  'inviteId',
  'updatedByUid',
  'createdAt',
  'updatedAt',
] as const;

export function validateElectionUserPayload(data: Record<string, unknown>): string | null {
  const keyErr = checkKeys(data, USER_ALLOWED_KEYS.filter((k) => k !== 'createdAt' && k !== 'updatedAt'), USER_ALLOWED_KEYS);
  if (keyErr) return keyErr;
  if (!isValidDocId(data.uid)) return 'UID pengguna tidak valid.';
  if (!isValidEmailAddress(data.email)) return 'Email tidak valid.';
  if (typeof data.emailLower !== 'string' || data.emailLower !== (data.email as string).toLowerCase()) {
    return 'emailLower harus sama dengan email huruf kecil.';
  }
  if (typeof data.namaLengkap !== 'string' || data.namaLengkap.length < 2 || data.namaLengkap.length > ELECTION_LIMITS.MAX_NAME) {
    return 'Nama lengkap harus 2–160 karakter.';
  }
  if (!ELECTION_ROLES.includes(data.role as ElectionRole)) return 'Role tidak valid.';
  if (!SCOPE_LEVELS.includes(data.scopeLevel as ScopeLevel)) return 'Tingkat cakupan tidak valid.';
  if (!isValidElectionCode(data.scopeCode)) return 'Kode cakupan tidak valid.';
  if (typeof data.scopeName !== 'string' || data.scopeName.length < 1 || data.scopeName.length > ELECTION_LIMITS.MAX_NAME) {
    return 'Nama cakupan wajib diisi.';
  }
  if (typeof data.tpsId !== 'string' || data.tpsId.length > ELECTION_LIMITS.MAX_ID) return 'ID TPS tidak valid.';
  if (!ACTIVE_STATUSES.includes(data.status as ActiveStatus)) return 'Status akun tidak valid.';
  if (typeof data.inviteId !== 'string' || data.inviteId.length > ELECTION_LIMITS.MAX_ID) return 'ID undangan tidak valid.';
  if (!isValidDocId(data.updatedByUid)) return 'ID pengubah tidak valid.';
  return null;
}

// Explicit admin-triggered seed for Kecamatan Cikupa linking the 14 official SIMO villages.
// Contains ZERO fake TPS, ZERO fake voters, and ZERO fake election results.
// Codes follow BPS/Kemendagri convention (36 = Banten, 3603 = Kab. Tangerang, 360318 = Kec. Cikupa) and remain editable.
export interface RegionSeedItem {
  id: string;
  data: Omit<RegionDoc, 'id' | 'createdAt' | 'updatedAt'>;
}

export function buildCikupaRegionSeed(periodId: string, createdByUid: string): RegionSeedItem[] {
  const items: Array<Omit<RegionDoc, 'id' | 'createdAt' | 'updatedAt'>> = [
    {
      electionPeriodId: periodId,
      kode: 'ID',
      nama: 'INDONESIA',
      level: 'NEGARA',
      parentCode: '',
      parentName: '',
      ancestorCodes: buildAncestorCodes(['ID']),
      kodeDesaSimo: '',
      catatan: 'Root wilayah nasional (dapat diedit).',
      createdByUid,
    },
    {
      electionPeriodId: periodId,
      kode: '36',
      nama: 'BANTEN',
      level: 'PROVINSI',
      parentCode: 'ID',
      parentName: 'INDONESIA',
      ancestorCodes: buildAncestorCodes(['ID', '36']),
      kodeDesaSimo: '',
      catatan: 'Provinsi Banten (kode dapat diedit).',
      createdByUid,
    },
    {
      electionPeriodId: periodId,
      kode: '3603',
      nama: 'KABUPATEN TANGERANG',
      level: 'KAB_KOTA',
      parentCode: '36',
      parentName: 'BANTEN',
      ancestorCodes: buildAncestorCodes(['ID', '36', '3603']),
      kodeDesaSimo: '',
      catatan: 'Kabupaten Tangerang (kode dapat diedit).',
      createdByUid,
    },
    {
      electionPeriodId: periodId,
      kode: '360318',
      nama: 'CIKUPA',
      level: 'KECAMATAN',
      parentCode: '3603',
      parentName: 'KABUPATEN TANGERANG',
      ancestorCodes: buildAncestorCodes(['ID', '36', '3603', '360318']),
      kodeDesaSimo: '',
      catatan: 'Kecamatan Cikupa — wilayah kerja DPC PSI Cikupa (kode dapat diedit).',
      createdByUid,
    },
  ];

  for (const v of OFFICIAL_VILLAGES) {
    const code = `360318-${v.kode}`;
    items.push({
      electionPeriodId: periodId,
      kode: code,
      nama: v.nama,
      level: 'DESA',
      parentCode: '360318',
      parentName: 'CIKUPA',
      ancestorCodes: buildAncestorCodes(['ID', '36', '3603', '360318', code]),
      kodeDesaSimo: v.kode,
      catatan: `Terhubung ke sheet resmi SIMO (${v.kode}).`,
      createdByUid,
    });
  }

  return items.map((data) => ({
    id: slugifyDocId(periodId, data.kode),
    data,
  }));
}
