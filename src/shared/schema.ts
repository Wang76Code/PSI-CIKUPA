// Shared schema, constants, RBAC permissions, and data utilities.
// Kept strictly compatible with Node 22 native TypeScript stripping (no enums, no parameter properties).

// Canonical Google Spreadsheet database title for automatic discovery & connection.
export const TARGET_SPREADSHEET_TITLE =
  'DATABASE ORGANISASI PARTAI SOLIDARITAS INDONESIA (PSI) DPC KECAMATAN CIKUPA – KABUPATEN TANGERANG';

export function normalizeSpreadsheetTitle(value: string): string {
  return String(value ?? '')
    .trim()
    .replace(/\.(xlsx|xls)$/i, '')
    .replace(/[\u2010-\u2015\u2212-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

const NORMALIZED_TARGET_SPREADSHEET_TITLE = normalizeSpreadsheetTitle(TARGET_SPREADSHEET_TITLE);

export function isTargetSpreadsheetTitle(value: string): boolean {
  return normalizeSpreadsheetTitle(value) === NORMALIZED_TARGET_SPREADSHEET_TITLE;
}

// Sentinel ID (matches 15+ char pattern) for the optional server-side APPS_SCRIPT_URL read-only bridge.
export const APPS_SCRIPT_SPREADSHEET_ID = 'apps-script-live-bridge';

export function isAppsScriptSpreadsheetId(value: string): boolean {
  return String(value ?? '').trim() === APPS_SCRIPT_SPREADSHEET_ID;
}

export const CORE_SHEETS = {
  DASHBOARD: 'DASHBOARD',
  USERS: 'USERS',
  PENGURUS_DPC: 'PENGURUS_DPC',
  PENGURUS_DPRT: 'PENGURUS_DPRT',
  ANGGOTA: 'ANGGOTA',
  DESA_KELURAHAN: 'DESA_KELURAHAN',
  DAFTAR_HADIR: 'DAFTAR_HADIR',
  RAPAT: 'RAPAT',
  JABATAN: 'JABATAN',
  LOG_AKTIVITAS: 'LOG_AKTIVITAS',
  PENGATURAN: 'PENGATURAN',
  DATA_DPC_CIKUPA: 'DATA DPC CIKUPA',
  INPUT_DATA_ANGGOTA: 'INPUT DATA ANGGOTA',
} as const;

export const SUPPORTING_SHEETS = {
  RIWAYAT_JABATAN: 'RIWAYAT_JABATAN',
  RIWAYAT_PERUBAHAN: 'RIWAYAT_PERUBAHAN',
  BACKUP_LOG: 'BACKUP_LOG',
} as const;

export interface OfficialVillage {
  kode: string;
  nama: string;
}

// Official 14 villages/kelurahan of Kecamatan Cikupa with codes verified from the uploaded DASHBOARD sheet.
export const OFFICIAL_VILLAGES: readonly OfficialVillage[] = [
  { kode: 'BTJ', nama: 'BITUNG JAYA' },
  { kode: 'BJG', nama: 'BOJONG' },
  { kode: 'BDM', nama: 'BUDI MULYA' },
  { kode: 'BDR', nama: 'BUNDER' },
  { kode: 'CBD', nama: 'CIBADAK' },
  { kode: 'CKP', nama: 'CIKUPA' },
  { kode: 'DKH', nama: 'DUKUH' },
  { kode: 'PGD', nama: 'PASIR GADUNG' },
  { kode: 'PJY', nama: 'PASIR JAYA' },
  { kode: 'SKD', nama: 'SUKADAMAI' },
  { kode: 'SKM', nama: 'SUKAMULYA' },
  { kode: 'SKN', nama: 'SUKANAGARA' },
  { kode: 'TLG', nama: 'TALAGA' },
  { kode: 'TLS', nama: 'TALAGASARI' },
] as const;

export const VILLAGE_SHEET_NAMES: readonly string[] = OFFICIAL_VILLAGES.map((v) => v.nama);

export const ALL_EXPECTED_SHEETS: readonly string[] = [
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
  CORE_SHEETS.INPUT_DATA_ANGGOTA,
];

export const SHEET_HEADERS: Record<string, readonly string[]> = {
  [CORE_SHEETS.USERS]: [
    'ID User',
    'Nama Lengkap',
    'Username',
    'Password Hash',
    'Role',
    'Tingkat Akses',
    'Wilayah Akses',
    'Status Akun',
    'Terakhir Login',
    'Dibuat Pada',
    'Email Disetujui',
  ],
  [CORE_SHEETS.PENGURUS_DPC]: [
    'ID Anggota',
    'Nama Lengkap',
    'NIK',
    'Jenis Kelamin',
    'Tempat Lahir',
    'Tanggal Lahir',
    'Umur',
    'Jabatan',
    'Desa / Kelurahan',
    'No. Telepon / WA',
    'Email',
    'Status Pengurus',
    'Keterangan',
  ],
  [CORE_SHEETS.PENGURUS_DPRT]: [
    'ID Anggota',
    'Nama Lengkap',
    'NIK',
    'Jenis Kelamin',
    'Tempat Lahir',
    'Tanggal Lahir',
    'Umur',
    'Jabatan',
    'Desa / Kelurahan',
    'No. Telepon / WA',
    'Email',
    'Status Pengurus',
    'Keterangan',
  ],
  [CORE_SHEETS.DATA_DPC_CIKUPA]: [
    'ID Anggota',
    'Nama Lengkap',
    'NIK',
    'Jenis Kelamin',
    'Tempat Lahir',
    'Tanggal Lahir',
    'Umur',
    'Jabatan',
    'Desa / Kelurahan',
    'No. Telepon / WA',
    'Email',
    'Status Pengurus',
    'Keterangan',
  ],
  [CORE_SHEETS.ANGGOTA]: [
    'ID Anggota',
    'Nama Lengkap',
    'NIK',
    'Jenis Kelamin',
    'Tempat Lahir',
    'Tanggal Lahir',
    'Umur',
    'Alamat Lengkap',
    'RT / RW',
    'Desa / Kelurahan',
    'No. Telepon / WA',
    'Email',
    'Jabatan',
    'Tanggal Bergabung',
    'Status Keanggotaan',
    'Keterangan',
  ],
  [CORE_SHEETS.DESA_KELURAHAN]: [
    'Kode Desa',
    'Desa / Kelurahan',
    'Kecamatan',
    'Kabupaten',
    'Status',
    'Keterangan',
  ],
  [CORE_SHEETS.RAPAT]: [
    'ID Rapat',
    'Judul Rapat',
    'Jenis Rapat',
    'Tanggal',
    'Waktu',
    'Tempat',
    'Tingkat',
    'Desa / Kelurahan',
    'Agenda',
    'Penanggung Jawab',
    'Hasil Rapat',
    'Notulen',
    'Status Rapat',
    'Dibuat Pada',
  ],
  [CORE_SHEETS.DAFTAR_HADIR]: [
    'ID Kehadiran',
    'ID Rapat',
    'Judul Rapat',
    'Tanggal',
    'ID Anggota',
    'Nama Lengkap',
    'Desa / Kelurahan',
    'Jabatan',
    'Status Kehadiran',
    'Jam Kehadiran',
    'Catatan',
    'Dicatat Oleh',
  ],
  [CORE_SHEETS.JABATAN]: ['ID_JABATAN', 'TINGKAT', 'NAMA_JABATAN', 'URUTAN', 'STATUS'],
  [CORE_SHEETS.LOG_AKTIVITAS]: ['Timestamp', 'User', 'Aksi', 'Sumber', 'Keterangan'],
  [CORE_SHEETS.PENGATURAN]: ['Kunci', 'Nilai', 'Keterangan', 'Diperbarui Pada', 'Diperbarui Oleh'],
  [SUPPORTING_SHEETS.RIWAYAT_JABATAN]: [
    'ID Riwayat',
    'ID Anggota',
    'Nama Lengkap',
    'Tingkat',
    'Desa / Kelurahan',
    'Jabatan Lama',
    'Jabatan Baru',
    'Tanggal Efektif',
    'Status',
    'Keterangan',
    'Dicatat Oleh',
    'Timestamp',
  ],
  [SUPPORTING_SHEETS.RIWAYAT_PERUBAHAN]: [
    'ID Riwayat',
    'Sumber',
    'ID Data',
    'Aksi',
    'Data Sebelum',
    'Data Sesudah',
    'Diubah Oleh',
    'Timestamp',
  ],
  [SUPPORTING_SHEETS.BACKUP_LOG]: [
    'ID Backup',
    'Timestamp',
    'Dibuat Oleh',
    'Jumlah Sheet',
    'Total Record',
    'Tipe',
    'Catatan',
    'Status',
  ],
};

export const VILLAGE_SHEET_HEADERS: readonly string[] = [
  'NO',
  'ID ANGGOTA',
  'NAMA LENGKAP',
  'NIK',
  'JENIS KELAMIN',
  'TEMPAT LAHIR',
  'TANGGAL LAHIR',
  'USIA',
  'ALAMAT LENGKAP',
  'RT / RW',
  'DESA / KELURAHAN',
  'NO. TELEPON / WA',
  'EMAIL',
  'JABATAN ORGANISASI',
  'TANGGAL BERGABUNG',
  'STATUS KEANGGOTAAN',
  'KETERANGAN',
];

export const ROLES = [
  'SUPER ADMIN',
  'ADMIN DPC',
  'ADMIN DPRt',
  'OPERATOR',
  'VIEWER',
] as const;

export type UserRole = (typeof ROLES)[number];

export const STATUS_KEANGGOTAAN = [
  'Aktif',
  'Belum Verifikasi',
  'Tidak Aktif',
  'Arsip',
] as const;

export type StatusKeanggotaan = (typeof STATUS_KEANGGOTAAN)[number];

export const STATUS_PENGURUS = ['Aktif', 'Tidak Aktif'] as const;
export const STATUS_RAPAT = ['Terjadwal', 'Berlangsung', 'Selesai', 'Dibatalkan'] as const;
export const JENIS_RAPAT = [
  'Rapat Pleno DPC',
  'Rapat Harian',
  'Rapat Koordinasi DPRt',
  'Konsolidasi Kader',
  'Kegiatan Sosial / Umum',
  'Lainnya',
] as const;
export const STATUS_KEHADIRAN = [
  'Hadir',
  'Izin',
  'Sakit',
  'Tanpa Keterangan',
] as const;

export interface SafeUser {
  idUser: string;
  namaLengkap: string;
  username: string;
  role: UserRole;
  tingkatAkses: string;
  wilayahAkses: string; // 'SEMUA' or exact village name
  statusAkun: string;
  terakhirLogin: string;
  dibuatPada: string;
  email?: string;
  version?: string;
}

export interface AnggotaRecord {
  idAnggota: string;
  idAnggotaMissing?: boolean;
  namaLengkap: string;
  nik: string;
  nikMasked?: boolean;
  jenisKelamin: string;
  tempatLahir: string;
  tanggalLahir: string;
  umur: string;
  alamatLengkap: string;
  rtRw: string;
  desaKelurahan: string;
  noTelepon: string;
  email: string;
  jabatan: string;
  tanggalBergabung: string;
  statusKeanggotaan: string;
  keterangan: string;
  version?: string;
  rowNumber?: number;
}

export interface PengurusRecord {
  idAnggota: string;
  idAnggotaMissing?: boolean;
  namaLengkap: string;
  nik: string;
  nikMasked?: boolean;
  jenisKelamin: string;
  tempatLahir: string;
  tanggalLahir: string;
  umur: string;
  jabatan: string;
  desaKelurahan: string;
  noTelepon: string;
  email: string;
  statusPengurus: string;
  keterangan: string;
  tingkat: 'DPC' | 'DPRt';
  version?: string;
  rowNumber?: number;
}

export interface JabatanRecord {
  idJabatan: string;
  tingkat: 'DPC' | 'DPRt';
  namaJabatan: string;
  urutan: number;
  status: string;
  version?: string;
  rowNumber?: number;
}

export interface WilayahRecord {
  kodeDesa: string;
  desaKelurahan: string;
  kecamatan: string;
  kabupaten: string;
  status: string;
  keterangan: string;
  version?: string;
  rowNumber?: number;
  // Computed statistics
  totalAnggota?: number;
  aktif?: number;
  tidakAktif?: number;
  belumVerifikasi?: number;
  lakiLaki?: number;
  perempuan?: number;
  jumlahDprt?: number;
}

export interface RapatRecord {
  idRapat: string;
  judulRapat: string;
  jenisRapat: string;
  tanggal: string;
  waktu: string;
  tempat: string;
  tingkat: string;
  desaKelurahan: string;
  agenda: string;
  penanggungJawab: string;
  hasilRapat: string;
  notulen: string;
  statusRapat: string;
  dibuatPada: string;
  version?: string;
  rowNumber?: number;
}

export interface KehadiranRecord {
  idKehadiran: string;
  idRapat: string;
  judulRapat: string;
  tanggal: string;
  idAnggota: string;
  namaLengkap: string;
  desaKelurahan: string;
  jabatan: string;
  statusKehadiran: string;
  jamKehadiran: string;
  catatan: string;
  dicatatOleh: string;
  version?: string;
  rowNumber?: number;
}

export interface LogRecord {
  timestamp: string;
  user: string;
  aksi: string;
  sumber: string;
  keterangan: string;
}

export interface RiwayatJabatanRecord {
  idRiwayat: string;
  idAnggota: string;
  namaLengkap: string;
  tingkat: string;
  desaKelurahan: string;
  jabatanLama: string;
  jabatanBaru: string;
  tanggalEfektif: string;
  status: string;
  keterangan: string;
  dicatatOleh: string;
  timestamp: string;
}

export interface RiwayatPerubahanRecord {
  idRiwayat: string;
  sumber: string;
  idData: string;
  aksi: string;
  dataSebelum: string;
  dataSesudah: string;
  diubahOleh: string;
  timestamp: string;
}

export interface BackupLogRecord {
  idBackup: string;
  timestamp: string;
  dibuatOleh: string;
  jumlahSheet: string;
  totalRecord: string;
  tipe: string;
  catatan: string;
  status: string;
}

export interface SettingRecord {
  kunci: string;
  nilai: string;
  keterangan: string;
  diperbaruiPada: string;
  diperbaruiOleh: string;
}

export interface SheetAuditItem {
  name: string;
  category: 'inti' | 'wilayah' | 'pendukung' | 'referensi' | 'lainnya';
  exists: boolean;
  headerRow: number;
  headers: string[];
  rowCount: number;
  hasFormulas: boolean;
  formulaCount: number;
  status: 'terisi' | 'kosong' | 'tidak_ada' | 'referensi';
  notes: string;
}

export interface AuditReport {
  spreadsheetTitle: string;
  auditedAt: string;
  totalSheets: number;
  sheets: SheetAuditItem[];
  missingCoreSheets: string[];
  missingVillageSheets: string[];
  missingSupportingSheets: string[];
  masterAnggotaCount: number;
  villageTotalCount: number;
  unmigratedVillageRows: number;
  unmigratedDpcRows: number;
  blankStatusCount: number;
  blankMasterIdCount?: number;
  blankVillageIdCount?: number;
  blankPengurusIdCount?: number;
  sheetsMissingIdHeader?: string[];
  duplicateIds: Array<{ id: string; locations: string[] }>;
  duplicateNiks: Array<{ nikMasked: string; count: number; locations: string[] }>;
  anomalies: string[];
}

export interface DashboardPayload {
  syncedAt: string;
  scopeLabel: string;
  kpis: {
    totalAnggota: number;
    totalPengurusDpc: number;
    totalPengurusDprt: number;
    totalDesa: number;
    anggotaAktif: number;
    anggotaTidakAktif: number;
    anggotaBelumVerifikasi: number;
    lakiLaki: number;
    perempuan: number;
    totalRapat: number;
    totalKegiatan: number;
    totalKehadiran: number;
  };
  charts: {
    perDesa: Array<{ desa: string; kode: string; total: number; aktif: number; lakiLaki: number; perempuan: number }>;
    gender: Array<{ name: string; value: number }>;
    status: Array<{ name: string; value: number }>;
    pengurus: Array<{ name: string; value: number }>;
    pertumbuhan: Array<{ bulan: string; tambah: number; kumulatif: number }>;
    perJabatan: Array<{ jabatan: string; jumlah: number }>;
  };
  rekapDesa: WilayahRecord[];
  recentLogs: LogRecord[];
  auditHint: {
    unmigratedVillageRows: number;
    unmigratedDpcRows: number;
    blankStatusCount: number;
    missingSupportingCount: number;
  };
}

export interface UserPermissions {
  canViewFullNik: boolean;
  canOverrideDuplicateNik: boolean;
  canManageUsers: boolean;
  canManageSettings: boolean;
  canBackupRestore: boolean;
  canAuditMigrate: boolean;
  canCreateAnggota: boolean;
  canEditAnggota: boolean;
  canDeleteAnggota: boolean;
  canPermanentDelete: boolean;
  canManageDpc: boolean;
  canManageDprt: boolean;
  canManageJabatan: boolean;
  canManageWilayah: boolean;
  canManageRapat: boolean;
  canDeleteRapat: boolean;
  canManageAbsensi: boolean;
  canImport: boolean;
  canExport: boolean;
  canViewLogs: boolean;
  isAllRegions: boolean;
  allowedVillage: string | null;
}

export function normalizeText(val: unknown): string {
  return String(val ?? '').trim();
}

export function normalizeMemberId(val: unknown): string {
  return String(val ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
    .slice(0, 50);
}

export function validateMemberId(id: string): string | null {
  if (!id) return null;
  if (/^[=+\-@\t\r]/.test(id)) {
    return 'ID Anggota tidak boleh diawali karakter rumus (=, +, -, @).';
  }
  if (/[?#%\\]/.test(id)) {
    return 'ID Anggota tidak boleh mengandung karakter ?, #, %, atau \\.';
  }
  return null;
}

export function normalizeKey(val: unknown): string {
  return String(val ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function normalizeRole(val: unknown): UserRole {
  const raw = String(val ?? '').trim().toUpperCase();
  if (raw === 'SUPER ADMIN' || raw === 'SUPERADMIN' || raw === 'SUPER_ADMIN') return 'SUPER ADMIN';
  if (raw === 'ADMIN DPC' || raw === 'ADMINDPC' || raw === 'ADMIN_DPC') return 'ADMIN DPC';
  if (raw === 'ADMIN DPRT' || raw === 'ADMINDPRT' || raw === 'ADMIN_DPRT') return 'ADMIN DPRt';
  if (raw === 'OPERATOR') return 'OPERATOR';
  return 'VIEWER';
}

export function normalizeGender(val: unknown): string {
  const raw = String(val ?? '').trim().toUpperCase();
  if (!raw) return '';
  if (raw === 'L' || raw.startsWith('LAKI') || raw === 'PRIA' || raw === 'M' || raw === 'MALE') {
    return 'Laki-laki';
  }
  if (raw === 'P' || raw.startsWith('PEREMPUAN') || raw === 'WANITA' || raw === 'F' || raw === 'FEMALE') {
    return 'Perempuan';
  }
  return String(val).trim();
}

export function normalizeMemberStatus(val: unknown): string {
  const raw = String(val ?? '').trim().toUpperCase();
  if (!raw) return 'Belum Verifikasi';
  if (raw === 'ARSIP' || raw === 'DIARSIPKAN' || raw === 'ARCHIVED') return 'Arsip';
  if (raw.includes('TIDAK') || raw.includes('NON') || raw.includes('MUNDUR')) return 'Tidak Aktif';
  if (raw.includes('BELUM') || raw.includes('PENDING') || raw.includes('MENUNGGU')) return 'Belum Verifikasi';
  if (raw.includes('AKTIF') || raw === 'TERVERIFIKASI' || raw === 'ACTIVE') return 'Aktif';
  return String(val).trim();
}

export function normalizeVillageName(val: unknown): string {
  const raw = String(val ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (!raw) return '';
  const exact = OFFICIAL_VILLAGES.find((v) => v.nama === raw || v.kode === raw);
  return exact ? exact.nama : raw;
}

export function getVillageCode(desaNama: string): string {
  const norm = normalizeVillageName(desaNama);
  const found = OFFICIAL_VILLAGES.find((v) => v.nama === norm);
  if (found) return found.kode;
  const cleaned = norm.replace(/[^A-Z]/g, '');
  return (cleaned.slice(0, 3) || 'CKP').padEnd(3, 'X');
}

export function maskNik(nik: string): string {
  const clean = String(nik ?? '').replace(/\s+/g, '').trim();
  if (!clean) return '—';
  if (clean.length <= 6) return '*'.repeat(clean.length);
  return `${clean.slice(0, 6)}${'*'.repeat(Math.max(4, clean.length - 10))}${clean.slice(-4)}`;
}

export function calculateAge(tanggalLahir: string): string {
  const raw = String(tanggalLahir ?? '').trim();
  if (!raw) return '';
  let parsed: Date | null = null;
  // Support YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY
  if (/^\d{4}-\d{1,2}-\d{1,2}/.test(raw)) {
    parsed = new Date(raw.slice(0, 10) + 'T00:00:00');
  } else if (/^\d{1,2}[/-]\d{1,2}[/-]\d{4}$/.test(raw)) {
    const [d, m, y] = raw.split(/[/-]/).map(Number);
    parsed = new Date(y, m - 1, d);
  } else {
    const tryDate = new Date(raw);
    if (!Number.isNaN(tryDate.getTime())) parsed = tryDate;
  }
  if (!parsed || Number.isNaN(parsed.getTime())) return '';
  const now = new Date();
  let age = now.getFullYear() - parsed.getFullYear();
  const monthDiff = now.getMonth() - parsed.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < parsed.getDate())) {
    age--;
  }
  if (age < 0 || age > 130) return '';
  return String(age);
}

export function toIsoDate(val: unknown): string {
  const raw = String(val ?? '').trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  if (/^\d{4}-\d{1,2}-\d{1,2}/.test(raw)) {
    const [y, m, d] = raw.slice(0, 10).split('-');
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  if (/^\d{1,2}[/-]\d{1,2}[/-]\d{4}$/.test(raw)) {
    const [d, m, y] = raw.split(/[/-]/);
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  const dt = new Date(raw);
  if (!Number.isNaN(dt.getTime())) {
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return raw;
}

export function formatIndonesianDate(val: string): string {
  const iso = toIsoDate(val);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return val || '—';
  const [y, m, d] = iso.split('-').map(Number);
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
    'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
  ];
  return `${d} ${months[m - 1] ?? m} ${y}`;
}

export function formatTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

// Neutralize spreadsheet formula injection characters when exporting CSV/Excel.
export function sanitizeSpreadsheetCell(value: unknown): string {
  const str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function getPermissions(user: Pick<SafeUser, 'role' | 'wilayahAkses'>): UserPermissions {
  const role = normalizeRole(user.role);
  const wilayah = normalizeVillageName(user.wilayahAkses);
  const hasAllRegions =
    role === 'SUPER ADMIN' ||
    role === 'ADMIN DPC' ||
    !wilayah ||
    wilayah === 'SEMUA' ||
    wilayah === 'ALL' ||
    wilayah === 'KECAMATAN CIKUPA';

  const isSuper = role === 'SUPER ADMIN';
  const isDpc = role === 'ADMIN DPC';
  const isDprt = role === 'ADMIN DPRt';
  const isOp = role === 'OPERATOR';

  return {
    canViewFullNik: isSuper || isDpc,
    canOverrideDuplicateNik: isSuper || isDpc,
    canManageUsers: isSuper,
    canManageSettings: isSuper,
    canBackupRestore: isSuper,
    canAuditMigrate: isSuper || isDpc,
    canCreateAnggota: isSuper || isDpc || isDprt || isOp,
    canEditAnggota: isSuper || isDpc || isDprt || isOp,
    canDeleteAnggota: isSuper || isDpc || isDprt,
    canPermanentDelete: isSuper,
    canManageDpc: isSuper || isDpc,
    canManageDprt: isSuper || isDpc || isDprt,
    canManageJabatan: isSuper || isDpc,
    canManageWilayah: isSuper || isDpc,
    canManageRapat: isSuper || isDpc || isDprt,
    canDeleteRapat: isSuper || isDpc,
    canManageAbsensi: isSuper || isDpc || isDprt || isOp,
    canImport: isSuper || isDpc || isDprt,
    canExport: true,
    canViewLogs: isSuper || isDpc || isDprt,
    isAllRegions: hasAllRegions,
    allowedVillage: hasAllRegions ? null : wilayah,
  };
}

export function getAppsScriptReadOnlyPermissions(user: Pick<SafeUser, 'role' | 'wilayahAkses'>): UserPermissions {
  const role = normalizeRole(user.role);
  const isPrivileged = role === 'SUPER ADMIN' || role === 'ADMIN DPC';
  return {
    canViewFullNik: isPrivileged,
    canOverrideDuplicateNik: false,
    canManageUsers: false,
    canManageSettings: false,
    canBackupRestore: false,
    canAuditMigrate: false,
    canCreateAnggota: false,
    canEditAnggota: false,
    canDeleteAnggota: false,
    canPermanentDelete: false,
    canManageDpc: false,
    canManageDprt: false,
    canManageJabatan: false,
    canManageWilayah: false,
    canManageRapat: false,
    canDeleteRapat: false,
    canManageAbsensi: false,
    canImport: false,
    canExport: true,
    canViewLogs: isPrivileged,
    isAllRegions: true,
    allowedVillage: null,
  };
}

export function extractSpreadsheetId(input: string): string | null {
  const trimmed = String(input ?? '').trim();
  if (!trimmed) return null;
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]{15,})/);
  if (urlMatch) return urlMatch[1];
  if (/^[a-zA-Z0-9-_]{15,}$/.test(trimmed)) return trimmed;
  return null;
}

export function canAccessVillage(user: Pick<SafeUser, 'role' | 'wilayahAkses'>, desa: string): boolean {
  const perms = getPermissions(user);
  if (perms.isAllRegions) return true;
  return normalizeVillageName(desa) === perms.allowedVillage;
}

export const REPORT_DEFINITIONS = [
  { id: 'all-anggota', label: 'Daftar Seluruh Anggota', category: 'Keanggotaan' },
  { id: 'anggota-per-desa', label: 'Daftar Anggota per Desa', category: 'Keanggotaan' },
  { id: 'anggota-aktif', label: 'Daftar Anggota Aktif', category: 'Keanggotaan' },
  { id: 'anggota-tidak-aktif', label: 'Daftar Anggota Tidak Aktif', category: 'Keanggotaan' },
  { id: 'anggota-gender', label: 'Daftar Anggota per Jenis Kelamin', category: 'Keanggotaan' },
  { id: 'pengurus-dpc', label: 'Daftar Pengurus DPC', category: 'Struktur' },
  { id: 'pengurus-dprt', label: 'Daftar Pengurus DPRt per Desa', category: 'Struktur' },
  { id: 'struktur-dpc', label: 'Struktur Organisasi DPC', category: 'Struktur' },
  { id: 'struktur-dprt', label: 'Struktur Organisasi DPRt', category: 'Struktur' },
  { id: 'rekap-wilayah', label: 'Rekapitulasi Anggota Seluruh Wilayah', category: 'Wilayah' },
  { id: 'laporan-rapat', label: 'Laporan Rapat & Kegiatan', category: 'Kegiatan' },
  { id: 'laporan-absensi', label: 'Laporan Absensi / Kehadiran', category: 'Kegiatan' },
  { id: 'laporan-aktivitas', label: 'Laporan Aktivitas Pengguna', category: 'Audit' },
] as const;

export type ReportType = (typeof REPORT_DEFINITIONS)[number]['id'];

const JABATAN_ROMAN_NUMERALS: Record<string, number> = {
  I: 1, II: 2, III: 3, IV: 4, V: 5,
  VI: 6, VII: 7, VIII: 8, IX: 9, X: 10,
  XI: 11, XII: 12, XIII: 13, XIV: 14, XV: 15,
  XVI: 16, XVII: 17, XVIII: 18, XIX: 19, XX: 20,
};

const JABATAN_UNIT_RE =
  /\b(BIDANG|BID|DIVISI|DIV|SEKSI|SIE|BAGIAN|BAG|DEPARTEMEN|DEPT|BIRO|BADAN|LEMBAGA|KOMISI|SUB|UNIT|TIM|SATGAS|BRIGADE|FRAKSI|KORWIL|KOORDINATOR|PANITIA|KELOMPOK|POKJA)\b/;
const JABATAN_SUB_UNIT_RE = /\b(SEKSI|SIE|SUB|BAGIAN|BAG|UNIT|POKJA)\b/;
const JABATAN_DEWAN_RE =
  /\b(DEWAN|PEMBINA|PENASIHAT|PENASEHAT|PERTIMBANGAN|MAJELIS|KEHORMATAN|PENGAWAS|PAKAR|SYURO|PELINDUNG)\b/;
const JABATAN_WAKIL_RE = /\b(WAKIL|WK|WAKA|WAKET|WAKETUA|WASEK|WASEKJEN|WABEN|WABEND|WABENDUM)\b/;
const JABATAN_FUNCTIONAL_RE =
  /\b(HUMAS|MEDIA|PUBLIKASI|DOKUMENTASI|OKK|BAPPILU|BAPILU|LOGISTIK|KADERISASI|ADVOKASI|HUKUM|SOSIAL|PEMUDA|KEPEMUDAAN|PEREMPUAN|KOMUNIKASI|KESEKRETARIATAN|PERLENGKAPAN|KEAMANAN|KESEHATAN|EKONOMI|UMKM|OLAHRAGA|SENI|BUDAYA|PENDIDIKAN|LINGKUNGAN|DATA|INFORMASI|IT|DIGITAL|KREATIF|JARINGAN|ORGANISASI|KEANGGOTAAN|PEMENANGAN|KAMPANYE|INFOKOM)\b/;

function extractLeadingOrdinal(rest: string): number {
  const first = rest.trim().split(' ')[0] ?? '';
  if (!first) return 0;
  if (/^\d{1,2}$/.test(first)) {
    const n = parseInt(first, 10);
    return n >= 1 ? Math.min(29, n) : 0;
  }
  return JABATAN_ROMAN_NUMERALS[first] ?? 0;
}

function getJabatanLevelRank(jabatan: string): number {
  const upper = String(jabatan ?? '').toUpperCase();
  if (/\bDPP\b/.test(upper)) return 0;
  if (/\bDPW\b/.test(upper)) return 1;
  if (/\bDPD\b/.test(upper)) return 2;
  if (/\bDPC\b/.test(upper)) return 3;
  if (/\b(DPRT|RANTING)\b/.test(upper)) return 5;
  return 4;
}

export function isEmptyJabatan(jabatan: string): boolean {
  const clean = String(jabatan ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  return (
    !clean ||
    clean === '-' ||
    clean === '—' ||
    clean === '–' ||
    clean === 'BELUM ADA' ||
    clean === 'TIDAK ADA' ||
    clean === 'NONE' ||
    clean === 'N/A'
  );
}

export function normalizeJabatanLookupKey(jabatan: string): string {
  return String(jabatan ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s*\((DPC|DPRT|DPD|DPP|DPW|KEC\.?|KECAMATAN|DESA|KEL\.?|KELURAHAN)(\s+[^)]*)?\)\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeJabatanForRank(jabatan: string): string {
  const base = normalizeJabatanLookupKey(jabatan)
    .replace(/[/\-–—.,:;()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const stripped = base
    .replace(/\s+(?:DPC|DPRT|DPD|DPW|DPP|PSI|KEC|KECAMATAN|DESA|KEL|KELURAHAN|KAB|KABUPATEN)\b.*$/, '')
    .trim();
  return stripped || base;
}

// Lower rank appears higher in the organization chart (Ketua -> bawah).
export function getJabatanHierarchyRank(jabatan: string): number {
  if (isEmptyJabatan(jabatan)) return 9900;
  const clean = normalizeJabatanForRank(jabatan);
  if (!clean) return 9900;

  // Advisory / supervisory councils placed below core executive hierarchy so Ketua stays strictly at the top.
  if (JABATAN_DEWAN_RE.test(clean)) {
    if (/\bKETUA\b/.test(clean) && !JABATAN_WAKIL_RE.test(clean)) return 550;
    if (JABATAN_WAKIL_RE.test(clean)) return 555;
    if (/\bSEKRETARIS\b/.test(clean)) return 560;
    if (/\bANGGOTA\b/.test(clean)) return 570;
    return 565;
  }

  // Acting / interim top-level executives.
  if (!JABATAN_WAKIL_RE.test(clean) && !JABATAN_UNIT_RE.test(clean)) {
    if (/^(PLT|PJS|PEJABAT)\s+KETUA(\s+RANTING)?$/.test(clean)) return 105;
    if (/^PLH\s+KETUA(\s+RANTING)?$/.test(clean)) return 106;
    if (/^(PLT|PLH|PJS|PEJABAT)\s+SEKRETARIS(\s+RANTING)?$/.test(clean)) return 205;
    if (/^(PLT|PLH|PJS|PEJABAT)\s+BENDAHARA(\s+RANTING)?$/.test(clean)) return 305;
  }

  // Core Ketua & Ketua Umum / Harian / Pelaksana / numbered Ketua.
  if (/^KETUA(\b|$)/.test(clean)) {
    const rest = clean.slice('KETUA'.length).trim();
    if (!rest || rest === 'RANTING') return 100;
    if (rest === 'UMUM') return 95;
    if (rest === 'HARIAN') return 120;
    if (rest === 'PELAKSANA') return 125;
    const ord = extractLeadingOrdinal(rest);
    if (ord > 0 && !JABATAN_UNIT_RE.test(rest)) return 130 + ord;
    if (JABATAN_SUB_UNIT_RE.test(rest)) return 420;
    return 400; // Ketua Bidang / Divisi / Departemen / Humas / OKK / Bappilu / etc.
  }

  // Wakil Ketua (with optional Roman/Arabic numeral).
  const wakilKetuaMatch = clean.match(/^(?:(?:WAKIL|WK)\s+KETUA|WAKETUA|WAKET|WAKA)(?:\s+(.*))?$/);
  if (wakilKetuaMatch) {
    const rest = (wakilKetuaMatch[1] ?? '').trim();
    if (!rest || rest === 'UMUM' || rest === 'RANTING') return 150;
    const ord = extractLeadingOrdinal(rest);
    if (ord > 0) return 150 + ord;
    if (JABATAN_UNIT_RE.test(rest)) return 450; // Keeps Ketua Bidang above Wakil Ketua Bidang.
    return 180; // e.g. Wakil Ketua Internal / Eksternal
  }

  // Wakil Sekretaris.
  const wakilSekMatch = clean.match(/^(?:(?:WAKIL|WK)\s+SEKRETARIS|WASEKJEN|WASEK)(?:\s+(.*))?$/);
  if (wakilSekMatch) {
    const rest = (wakilSekMatch[1] ?? '').trim();
    if (!rest || rest === 'UMUM' || rest === 'JENDERAL' || rest === 'RANTING') return 250;
    const ord = extractLeadingOrdinal(rest);
    if (ord > 0) return 250 + ord;
    if (JABATAN_UNIT_RE.test(rest)) return 465;
    return 280;
  }

  // Wakil Bendahara.
  const wakilBendMatch = clean.match(/^(?:(?:WAKIL|WK)\s+BENDAHARA|WABENDUM|WABEND|WABEN)(?:\s+(.*))?$/);
  if (wakilBendMatch) {
    const rest = (wakilBendMatch[1] ?? '').trim();
    if (!rest || rest === 'UMUM' || rest === 'RANTING') return 350;
    const ord = extractLeadingOrdinal(rest);
    if (ord > 0) return 350 + ord;
    if (JABATAN_UNIT_RE.test(rest)) return 475;
    return 380;
  }

  // Core Sekretaris vs Sekretaris Bidang/Divisi.
  if (/^(SEKJEN|SEKUM)(\b|$)/.test(clean)) return 200;
  if (/^SEKRETARIS(\b|$)/.test(clean)) {
    const rest = clean.slice('SEKRETARIS'.length).trim();
    if (!rest || rest === 'UMUM' || rest === 'JENDERAL' || rest === 'RANTING') return 200;
    if (rest === 'HARIAN') return 208;
    const ord = extractLeadingOrdinal(rest);
    if (ord > 0 && !JABATAN_UNIT_RE.test(rest)) return 210 + ord;
    return 460;
  }

  // Core Bendahara vs Bendahara Bidang/Divisi.
  if (/^BENDUM(\b|$)/.test(clean)) return 300;
  if (/^BENDAHARA(\b|$)/.test(clean)) {
    const rest = clean.slice('BENDAHARA'.length).trim();
    if (!rest || rest === 'UMUM' || rest === 'RANTING') return 300;
    const ord = extractLeadingOrdinal(rest);
    if (ord > 0 && !JABATAN_UNIT_RE.test(rest)) return 310 + ord;
    return 470;
  }

  // Unit deputies (Wakil Kepala Bidang, Wakil Kabid, Wakil Kadiv, etc.).
  if (
    /^(?:WAKIL|WK)\s+(?:KEPALA|KABID|KADIV|KASI|KABAG|KADEP|KARO|DIREKTUR|KOMANDAN|PANGLIMA|BIDANG|DIVISI|SEKSI)\b/.test(
      clean,
    )
  ) {
    return 450;
  }

  // Unit heads & field coordinators.
  if (/^(?:KOORDINATOR\s+BIDANG|KORBID)\b/.test(clean)) return 400;
  if (/^(?:KASI|KEPALA\s+(?:SEKSI|SIE|BAGIAN|BAG|SUB|UNIT))\b/.test(clean)) return 420;
  if (/^(?:KEPALA|KABID|KADIV|KABAG|KADEP|KARO|DIREKTUR|KOMANDAN|PANGLIMA|PIMPINAN)\b/.test(clean)) {
    return JABATAN_SUB_UNIT_RE.test(clean) ? 420 : 400;
  }

  // Coordinators (field / village / TPS / event).
  if (/^(?:(?:WAKIL|WK)\s+KOORDINATOR|WAKOOR)\b/.test(clean)) return 520;
  if (/^(?:KOORDINATOR|KOOR|KORCAM|KORDES|KORWIL|KORLAP|KORTPS|PJ|PENANGGUNG\s+JAWAB)\b/.test(clean)) return 500;

  // Staff, operators, task forces, and general committee roles (checked before unit keywords so "Tim Media" stays here).
  if (/^(?:STAF|STAFF|ADMIN|ADMINISTRASI|OPERATOR|TENAGA)\b/.test(clean)) return 710;
  if (/^(?:SATGAS|BRIGADE|TIM)\b/.test(clean)) return 730;
  if (/^PENGURUS\b/.test(clean)) return 740;

  // Members / cadres (distinguish committee members like "Anggota Bidang OKK" from general "Anggota / Kader").
  if (/^(?:ANGGOTA|PERSONEL|PERSONIL)\b/.test(clean)) {
    if (JABATAN_UNIT_RE.test(clean) || JABATAN_FUNCTIONAL_RE.test(clean)) return 700;
    return 900;
  }
  if (/^KADER\b/.test(clean)) return 900;
  if (/^SAKSI\b/.test(clean)) return 910;
  if (/^RELAWAN\b/.test(clean)) return 920;
  if (/^(?:SIMPATISAN|PENDUKUNG|CALON\s+ANGGOTA)\b/.test(clean)) return 930;

  // Bare division / section / functional titles (e.g. "Bidang OKK", "Divisi Media", "Humas").
  if (JABATAN_UNIT_RE.test(clean)) return 600;
  if (JABATAN_FUNCTIONAL_RE.test(clean)) return 620;

  // Any other custom non-empty position sits below Pengurus and above general Anggota/Kader.
  return 800;
}

export function buildJabatanOrderMap(
  list: readonly Pick<JabatanRecord, 'tingkat' | 'namaJabatan' | 'urutan'>[],
  tingkat?: 'DPC' | 'DPRt',
): Map<string, number> {
  const map = new Map<string, number>();
  for (const j of list) {
    if (tingkat && j.tingkat !== tingkat) continue;
    const key = normalizeJabatanLookupKey(j.namaJabatan);
    if (!key) continue;
    const prev = map.get(key);
    if (prev === undefined || j.urutan < prev) {
      map.set(key, j.urutan);
    }
    const rawUpper = String(j.namaJabatan ?? '').trim().toUpperCase();
    if (rawUpper && rawUpper !== key) {
      const prevRaw = map.get(rawUpper);
      if (prevRaw === undefined || j.urutan < prevRaw) {
        map.set(rawUpper, j.urutan);
      }
    }
  }
  return map;
}

export function compareJabatan(
  a: string,
  b: string,
  orderMap?: ReadonlyMap<string, number>,
): number {
  const rankA = getJabatanHierarchyRank(a);
  const rankB = getJabatanHierarchyRank(b);
  if (rankA !== rankB) return rankA - rankB;

  if (orderMap && orderMap.size > 0) {
    const keyA = normalizeJabatanLookupKey(a);
    const keyB = normalizeJabatanLookupKey(b);
    const rawA = String(a ?? '').trim().toUpperCase();
    const rawB = String(b ?? '').trim().toUpperCase();
    const orderA = orderMap.get(rawA) ?? orderMap.get(keyA) ?? Number.MAX_SAFE_INTEGER;
    const orderB = orderMap.get(rawB) ?? orderMap.get(keyB) ?? Number.MAX_SAFE_INTEGER;
    if (orderA !== orderB) return orderA - orderB;
  }

  const levelDiff = getJabatanLevelRank(a) - getJabatanLevelRank(b);
  if (levelDiff !== 0) return levelDiff;

  return (
    normalizeJabatanLookupKey(a).localeCompare(normalizeJabatanLookupKey(b), 'id', { numeric: true }) ||
    String(a ?? '').localeCompare(String(b ?? ''), 'id', { numeric: true })
  );
}

