// Shared schema, RBAC matrix (10 roles), meeting categories, validation helpers,
// and official structural seed builders for:
// "SISTEM INFORMASI KOORDINASI DAN KONSOLIDASI PSI DPC CIKUPA".
// Strictly compatible with Node 22 native TypeScript stripping (no enums, no parameter properties).

import type { Timestamp } from 'firebase/firestore';
import { OFFICIAL_VILLAGES } from './schema';

export const COORD_BOOTSTRAP_ADMIN_EMAIL = 'indo.betta.world@gmail.com';
export const COORD_MODULE_TITLE = 'SISTEM INFORMASI KOORDINASI DAN KONSOLIDASI PSI DPC CIKUPA';

// Collection names prefixed with coord_ so zero collisions with existing Election collections.
export const COORD_COLLECTIONS = {
  USERS: 'coord_users',
  INVITES: 'coord_invites',
  ORGANIZATIONS: 'coord_organizations',
  POSITIONS: 'coord_positions',
  MEMBERS: 'coord_members',
  MEETING_TYPES: 'coord_meeting_types',
  MEETINGS: 'coord_meetings',
  INVITATIONS: 'coord_invitations',
  ATTENDANCE: 'coord_attendance',
  AGENDAS: 'coord_agendas',
  MINUTES: 'coord_minutes',
  DECISIONS: 'coord_decisions',
  TASKS: 'coord_tasks',
  DOCUMENTS: 'coord_documents',
  PHOTOS: 'coord_photos',
  AUDIT_LOGS: 'coord_audit_logs',
  NOTIFICATIONS: 'coord_notifications',
} as const;

export const COORD_LIMITS = {
  maxId: 128,
  maxCode: 64,
  maxName: 160,
  maxTitle: 220,
  maxShort: 120,
  maxEmail: 200,
  maxPhone: 32,
  maxAddress: 300,
  maxUrl: 500,
  maxSummary: 1500,
  maxBody: 4000,
  maxNote: 2000,
  maxArraySmall: 30,
  maxParticipants: 200,
} as const;

// 10-Role RBAC Hierarchy requested in Section 10
export const COORD_ROLES = [
  'Super Administrator',
  'Administrator DPC',
  'Ketua DPC',
  'Sekretaris DPC',
  'Bendahara DPC',
  'Koordinator Bidang',
  'Ketua DPRt',
  'Sekretaris DPRt',
  'Administrator DPRt',
  'Anggota',
] as const;
export type CoordRole = (typeof COORD_ROLES)[number];

export const COORD_SCOPE_LEVELS = ['DPC', 'DPRT', 'BIDANG', 'UNIT'] as const;
export type CoordScopeLevel = (typeof COORD_SCOPE_LEVELS)[number];

export const COORD_ACTIVE_STATUSES = ['Aktif', 'Nonaktif'] as const;
export type CoordActiveStatus = (typeof COORD_ACTIVE_STATUSES)[number];

// Section 2: Configurable Organization Structure levels
export const ORG_TYPES = [
  'DPC',
  'DPRt',
  'Divisi / Bidang',
  'Koordinator Wilayah / Unit Kerja',
  'Anggota & Pelaksana',
] as const;
export type OrgType = (typeof ORG_TYPES)[number];

// Section 4: 10 official meeting categories
export const DEFAULT_MEETING_TYPES = [
  { code: 'RAKOR-DPC', name: 'Rapat Koordinasi DPC', level: 'DPC', description: 'Koordinasi rutin jajaran pengurus DPC PSI Kecamatan Cikupa.' },
  { code: 'KONSOL-DPC', name: 'Rapat Konsolidasi DPC', level: 'DPC', description: 'Konsolidasi internal dan penguatan strategi DPC.' },
  { code: 'RAKOR-DPC-DPRT', name: 'Rapat Koordinasi DPC dan DPRt', level: 'DPC', description: 'Sinergi program kerja dan instruksi antara DPC dan seluruh DPRt.' },
  { code: 'KONSOL-DPRT', name: 'Rapat Konsolidasi DPRt', level: 'DPRT', description: 'Konsolidasi kepengurusan dan anggota tingkat desa/kelurahan.' },
  { code: 'INTERNAL-PENGURUS', name: 'Rapat Internal Pengurus', level: 'DPC', description: 'Pembahasan teknis tata kelola internal pengurus.' },
  { code: 'BIDANG-DIVISI', name: 'Rapat Bidang atau Divisi', level: 'BIDANG', description: 'Rapat khusus koordinator dan anggota divisi/bidang.' },
  { code: 'EVALUASI-ORG', name: 'Rapat Evaluasi Organisasi', level: 'DPC', description: 'Evaluasi kinerja organisasi, capaian target, dan kendala lapangan.' },
  { code: 'RAKER', name: 'Rapat Kerja', level: 'DPC', description: 'Perumusan program kerja dan rencana aksi organisasi.' },
  { code: 'RAPAT-KHUSUS', name: 'Rapat Khusus', level: 'DPC', description: 'Rapat darurat atau agenda strategis tertentu.' },
  { code: 'PENGUATAN-STRUKTUR', name: 'Rapat Pembentukan dan Penguatan Struktur', level: 'DPRT', description: 'Pembentukan, penyegaran, dan penguatan kepengurusan DPC/DPRt.' },
] as const;

export const MEETING_LEVELS = ['DPC', 'DPC & DPRt', 'DPRt', 'Divisi / Bidang', 'Unit Kerja'] as const;
export type MeetingLevel = (typeof MEETING_LEVELS)[number];

export const MEETING_STATUSES = [
  'Terjadwal',
  'Berlangsung',
  'Selesai',
  'Ditunda',
  'Dibatalkan',
] as const;
export type MeetingStatus = (typeof MEETING_STATUSES)[number];

export const INVITATION_RSVP_STATUSES = [
  'Menunggu',
  'Konfirmasi Hadir',
  'Izin',
  'Berhalangan',
] as const;
export type InvitationRsvpStatus = (typeof INVITATION_RSVP_STATUSES)[number];

// Section 5: 5 official attendance statuses
export const ATTENDANCE_STATUSES = [
  'Hadir',
  'Izin',
  'Sakit',
  'Tidak hadir',
  'Terlambat',
] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const MINUTES_STATUSES = ['Draf', 'Menunggu Pengesahan', 'Disahkan'] as const;
export type MinutesStatus = (typeof MINUTES_STATUSES)[number];

// Section 7: 5 official follow-up task statuses
export const TASK_STATUSES = [
  'Belum dikerjakan',
  'Sedang dikerjakan',
  'Dalam evaluasi',
  'Selesai',
  'Ditunda',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ['Rendah', 'Sedang', 'Tinggi', 'Mendesak'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const COORD_NOTIFICATION_TYPES = [
  'Undangan Rapat Baru',
  'Perubahan Jadwal Rapat',
  'Pengingat Rapat',
  'Tugas Tindak Lanjut',
  'Tenggat Waktu',
  'Pengesahan Notulen',
  'Keputusan Rapat Baru',
] as const;
export type CoordNotificationType = (typeof COORD_NOTIFICATION_TYPES)[number];

export const COORD_AUDIT_MODULES = [
  'AKSES',
  'STRUKTUR',
  'JABATAN',
  'ANGGOTA_STRUKTUR',
  'JENIS_RAPAT',
  'RAPAT',
  'UNDANGAN',
  'ABSENSI',
  'AGENDA',
  'NOTULEN',
  'KEPUTUSAN',
  'TINDAK_LANJUT',
  'DOKUMEN',
  'FOTO',
  'SYNC_SHEETS',
  'LOGIN',
] as const;
export type CoordAuditModule = (typeof COORD_AUDIT_MODULES)[number];

// Firestore Document Shapes
export interface CoordUserDoc {
  uid: string;
  email: string;
  namaLengkap: string;
  role: CoordRole;
  scopeLevel: CoordScopeLevel;
  organizationId: string;
  villageCode: string; // '' for DPC-wide
  villageName: string; // '' or 'SEMUA' for DPC-wide
  jabatan: string;
  noTelepon: string;
  status: CoordActiveStatus;
  invitedByUid: string;
  inviteId?: string;
  lastLoginAt?: Timestamp;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CoordInviteDoc {
  id: string; // sha256 hex of lowercase email
  email: string;
  namaLengkap: string;
  role: CoordRole;
  scopeLevel: CoordScopeLevel;
  organizationId: string;
  villageCode: string;
  villageName: string;
  jabatan: string;
  noTelepon: string;
  status: 'Menunggu' | 'Diterima' | 'Dicabut';
  invitedByUid: string;
  invitedByEmail: string;
  claimedByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface OrganizationDoc {
  id: string;
  kode: string;
  nama: string;
  tipe: OrgType;
  parentId: string;
  villageCode: string; // '' for DPC/divisi tingkat kecamatan
  villageName: string;
  alamatSekretariat: string;
  noKontak: string;
  keterangan: string;
  status: CoordActiveStatus;
  sortOrder: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface OrgPositionDoc {
  id: string;
  kode: string;
  namaJabatan: string;
  tipeOrganisasi: OrgType;
  levelUrutan: number;
  atasanJabatan: string;
  deskripsiTugas: string;
  status: CoordActiveStatus;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AssignmentHistoryEntry {
  jabatan: string;
  organisasi: string;
  mulai: string; // YYYY-MM-DD
  selesai: string; // YYYY-MM-DD or ''
  keterangan: string;
}

export interface OrgMemberDoc {
  id: string;
  idAnggotaSimo: string;
  namaLengkap: string;
  jabatanId: string;
  jabatanNama: string;
  organizationId: string;
  organizationNama: string;
  tipeOrganisasi: OrgType;
  villageCode: string;
  villageName: string;
  noKontak: string;
  email: string;
  atasanNama: string;
  statusKepengurusan: CoordActiveStatus;
  tanggalMulai: string; // YYYY-MM-DD
  riwayatPenugasan: AssignmentHistoryEntry[];
  catatan: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MeetingTypeDoc {
  id: string;
  code: string;
  name: string;
  level: CoordScopeLevel;
  description: string;
  status: CoordActiveStatus;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MeetingDoc {
  id: string;
  nomorAgenda: string;
  judul: string;
  meetingTypeId: string;
  meetingTypeName: string;
  penyelenggaraId: string;
  penyelenggaraNama: string;
  tingkat: MeetingLevel;
  villageCode: string; // '' if DPC-wide
  villageName: string; // 'SEMUA' if DPC-wide
  tanggal: string; // YYYY-MM-DD
  jamMulai: string; // HH:mm
  jamSelesai: string; // HH:mm
  lokasi: string;
  pimpinanNama: string;
  pimpinanUid: string;
  moderatorNama: string;
  notulisNama: string;
  notulisUid: string;
  targetHasil: string;
  ringkasanAgenda: string;
  status: MeetingStatus;
  qrToken: string; // random token encoded into QR attendance URL
  totalDiundang: number;
  totalHadir: number;
  isDeleted: boolean;
  deletedAtStr: string;
  deletedByEmail: string;
  deleteReason: string;
  sheetsSyncId: string; // matched ID in Google Sheets RAPAT sheet if synced
  sheetsSyncedAtStr: string;
  createdByUid: string;
  createdByName: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MeetingInvitationDoc {
  id: string;
  meetingId: string;
  meetingTitle: string;
  meetingDate: string;
  villageCode: string;
  recipientUid: string;
  recipientMemberId: string;
  recipientName: string;
  recipientJabatan: string;
  recipientPhone: string;
  recipientEmail: string;
  statusRsvp: InvitationRsvpStatus;
  catatanRsvp: string;
  sentAtStr: string;
  respondedAtStr: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MeetingAttendanceDoc {
  id: string;
  meetingId: string;
  villageCode: string;
  participantUid: string;
  participantMemberId: string;
  participantName: string;
  jabatan: string;
  organizationNama: string;
  statusKehadiran: AttendanceStatus;
  checkInTime: string; // ISO or HH:mm:ss
  checkOutTime: string;
  metode: 'QR Code' | 'Manual';
  keterangan: string;
  recordedByEmail: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MeetingAgendaDoc {
  id: string;
  meetingId: string;
  villageCode: string;
  urutan: number;
  topik: string;
  pembicara: string;
  durasiMenit: number;
  keterangan: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MeetingMinutesDoc {
  id: string; // same as meetingId for 1:1 normalized lookup
  meetingId: string;
  villageCode: string;
  pembukaan: string;
  pokokPembahasan: string;
  penyampaianLaporan: string;
  masukanPeserta: string;
  kesimpulan: string;
  keputusanRingkas: string;
  penanggungJawab: string;
  batasWaktu: string; // YYYY-MM-DD or ''
  catatanTambahan: string;
  status: MinutesStatus;
  notulisName: string;
  disahkanOlehName: string;
  disahkanOlehUid: string;
  disahkanAtStr: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MeetingDecisionDoc {
  id: string;
  meetingId: string;
  meetingTitle: string;
  villageCode: string;
  nomorKeputusan: string;
  isiKeputusan: string;
  penanggungJawab: string;
  targetPenyelesaian: string; // YYYY-MM-DD
  prioritas: TaskPriority;
  convertedTaskId: string;
  createdByEmail: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface FollowUpTaskDoc {
  id: string;
  meetingId: string;
  meetingTitle: string;
  decisionId: string;
  nomorKeputusan: string;
  deskripsi: string;
  penanggungJawab: string;
  penanggungJawabUid: string;
  tingkatOrganisasi: string;
  villageCode: string;
  villageName: string;
  targetPenyelesaian: string; // YYYY-MM-DD
  prioritas: TaskPriority;
  status: TaskStatus;
  buktiUrl: string;
  buktiCatatan: string;
  catatanEvaluasi: string;
  createdByEmail: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MeetingDocumentDoc {
  id: string;
  meetingId: string;
  villageCode: string;
  namaDokumen: string;
  kategori: 'Undangan' | 'Materi' | 'Lampiran' | 'Notulen PDF' | 'Lainnya';
  url: string;
  deskripsi: string;
  uploadedByEmail: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MeetingPhotoDoc {
  id: string;
  meetingId: string;
  villageCode: string;
  judul: string;
  url: string;
  keterangan: string;
  uploadedByEmail: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CoordAuditLogDoc {
  id: string;
  module: CoordAuditModule;
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'RESTORE' | 'APPROVE' | 'CHECKIN' | 'SYNC' | 'LOGIN';
  targetId: string;
  targetLabel: string;
  villageCode: string;
  summary: string;
  actorUid: string;
  actorEmail: string;
  actorName: string;
  actorRole: string;
  createdAt?: Timestamp;
}

export interface CoordNotificationDoc {
  id: string;
  type: CoordNotificationType;
  title: string;
  message: string;
  recipientUid: string; // '' if broadcast to village/DPC
  villageCode: string; // '' if DPC-wide
  meetingId: string;
  taskId: string;
  isReadByUids: string[];
  createdByEmail: string;
  createdAt?: Timestamp;
}

// RBAC Permissions Matrix (10 roles)
export interface CoordPermissions {
  isActive: boolean;
  isSuperAdmin: boolean;
  isDpcLevel: boolean;
  isDprtLevel: boolean;
  canViewAllRegions: boolean;
  canManageUsers: boolean;
  canManageStructure: boolean;
  canCreateMeeting: boolean;
  canEditMeeting: boolean;
  canSoftDeleteMeeting: boolean;
  canHardDeleteOrRestore: boolean;
  canManageInvitations: boolean;
  canRecordAttendance: boolean;
  canEditMinutes: boolean;
  canApproveMinutes: boolean;
  canManageTasks: boolean;
  canViewReports: boolean;
  canSyncSheets: boolean;
  canViewAuditLogs: boolean;
}

export const DPC_WIDE_ROLES: readonly CoordRole[] = [
  'Super Administrator',
  'Administrator DPC',
  'Ketua DPC',
  'Sekretaris DPC',
  'Bendahara DPC',
  'Koordinator Bidang',
];

export function isDpcWideRole(role: CoordRole): boolean {
  return DPC_WIDE_ROLES.includes(role);
}

export function getCoordPermissions(user: CoordUserDoc | null | undefined): CoordPermissions {
  if (!user || user.status !== 'Aktif') {
    return {
      isActive: false,
      isSuperAdmin: false,
      isDpcLevel: false,
      isDprtLevel: false,
      canViewAllRegions: false,
      canManageUsers: false,
      canManageStructure: false,
      canCreateMeeting: false,
      canEditMeeting: false,
      canSoftDeleteMeeting: false,
      canHardDeleteOrRestore: false,
      canManageInvitations: false,
      canRecordAttendance: false,
      canEditMinutes: false,
      canApproveMinutes: false,
      canManageTasks: false,
      canViewReports: false,
      canSyncSheets: false,
      canViewAuditLogs: false,
    };
  }

  const r = user.role;
  const isSuper = r === 'Super Administrator';
  const isDpcAdmin = r === 'Administrator DPC';
  const isKetuaDpc = r === 'Ketua DPC';
  const isSekretarisDpc = r === 'Sekretaris DPC';
  const isBendaharaDpc = r === 'Bendahara DPC';
  const isKoordBidang = r === 'Koordinator Bidang';
  const isKetuaDprt = r === 'Ketua DPRt';
  const isSekretarisDprt = r === 'Sekretaris DPRt';
  const isAdminDprt = r === 'Administrator DPRt';

  const dpcLevel = isDpcWideRole(r);
  const dprtLevel = isKetuaDprt || isSekretarisDprt || isAdminDprt;

  return {
    isActive: true,
    isSuperAdmin: isSuper,
    isDpcLevel: dpcLevel,
    isDprtLevel: dprtLevel,
    canViewAllRegions: dpcLevel,
    canManageUsers: isSuper || isDpcAdmin,
    canManageStructure: isSuper || isDpcAdmin || isKetuaDpc || isSekretarisDpc || isKetuaDprt || isAdminDprt,
    canCreateMeeting: isSuper || isDpcAdmin || isKetuaDpc || isSekretarisDpc || isKoordBidang || isKetuaDprt || isSekretarisDprt || isAdminDprt,
    canEditMeeting: isSuper || isDpcAdmin || isKetuaDpc || isSekretarisDpc || isKoordBidang || isKetuaDprt || isSekretarisDprt || isAdminDprt,
    canSoftDeleteMeeting: isSuper || isDpcAdmin || isKetuaDpc || isSekretarisDpc,
    canHardDeleteOrRestore: isSuper,
    canManageInvitations: isSuper || isDpcAdmin || isKetuaDpc || isSekretarisDpc || isKoordBidang || isKetuaDprt || isSekretarisDprt || isAdminDprt,
    canRecordAttendance: isSuper || isDpcAdmin || isKetuaDpc || isSekretarisDpc || isKoordBidang || isKetuaDprt || isSekretarisDprt || isAdminDprt,
    canEditMinutes: isSuper || isDpcAdmin || isKetuaDpc || isSekretarisDpc || isKoordBidang || isKetuaDprt || isSekretarisDprt || isAdminDprt,
    canApproveMinutes: isSuper || isKetuaDpc || isSekretarisDpc || isKetuaDprt,
    canManageTasks: isSuper || isDpcAdmin || isKetuaDpc || isSekretarisDpc || isBendaharaDpc || isKoordBidang || isKetuaDprt || isSekretarisDprt || isAdminDprt,
    canViewReports: true,
    canSyncSheets: isSuper || isDpcAdmin || isSekretarisDpc,
    canViewAuditLogs: isSuper || isDpcAdmin || isKetuaDpc || isSekretarisDpc,
  };
}

export function formatCoordScopeBadge(user: CoordUserDoc): string {
  if (isDpcWideRole(user.role)) {
    return user.role === 'Koordinator Bidang' ? 'DPC · Bidang / Divisi' : 'Seluruh Wilayah DPC Cikupa';
  }
  return user.villageName ? `DPRt ${user.villageName}` : user.villageCode || 'Terbatas Wilayah';
}

// Safe helpers
export function cleanCoordText(val: unknown, maxLen: number): string {
  return String(val ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function isValidSafeHttpsUrl(raw: string): boolean {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return false;
  if (trimmed.length > COORD_LIMITS.maxUrl) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isValidDocId(id: string): boolean {
  return typeof id === 'string' && id.length >= 1 && id.length <= COORD_LIMITS.maxId && /^[a-zA-Z0-9_-]+$/.test(id);
}

export function isValidIsoDate(val: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(val ?? '').trim());
}

export function slugifyCoordId(prefix: string, raw: string): string {
  const cleaned = String(raw ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  const tail = Math.random().toString(36).slice(2, 7).toUpperCase();
  const base = cleaned || 'ITEM';
  return `${prefix}_${base}_${tail}`.slice(0, COORD_LIMITS.maxId);
}

export function generateQrToken(): string {
  const bytes = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
    return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
}

// Automatic Agenda Numbering (Section 3)
export function generateAgendaNumber(params: {
  tingkat: MeetingLevel;
  villageCode?: string;
  tanggal: string;
  sequence: number;
}): string {
  const dateStr = isValidIsoDate(params.tanggal) ? params.tanggal : new Date().toISOString().slice(0, 10);
  const [yyyy, mm] = dateStr.split('-');
  const lvl =
    params.tingkat === 'DPRt' && params.villageCode
      ? `DPRT-${params.villageCode.toUpperCase()}`
      : params.tingkat === 'Divisi / Bidang'
        ? 'BID'
        : params.tingkat === 'Unit Kerja'
          ? 'UNIT'
          : 'DPC';
  const seq = String(Math.max(1, params.sequence)).padStart(3, '0');
  return `RPT/PSI-CKP/${lvl}/${yyyy}/${mm}/${seq}`;
}

export function generateDecisionNumber(nomorAgenda: string, sequence: number): string {
  const tail = nomorAgenda.split('/').slice(-2).join('') || '01';
  return `KEP/${tail}/${String(Math.max(1, sequence)).padStart(2, '0')}`;
}

export function isTaskOverdue(task: Pick<FollowUpTaskDoc, 'targetPenyelesaian' | 'status'>): boolean {
  if (task.status === 'Selesai') return false;
  if (!isValidIsoDate(task.targetPenyelesaian)) return false;
  const today = new Date().toISOString().slice(0, 10);
  return task.targetPenyelesaian < today;
}

export function buildMeetingWhatsAppText(params: {
  meeting: MeetingDoc;
  checkInUrl?: string;
  recipientName?: string;
}): string {
  const m = params.meeting;
  const greeting = params.recipientName ? `Yth. ${params.recipientName},` : 'Yth. Pengurus & Kader PSI DPC Kecamatan Cikupa,';
  const lines = [
    '*UNDANGAN RAPAT RESMI*',
    '*PSI DPC KECAMATAN CIKUPA*',
    '',
    greeting,
    '',
    `Dengan hormat, mengundang Bapak/Ibu/Saudara/i untuk menghadiri:`,
    `• *No. Agenda:* ${m.nomorAgenda}`,
    `• *Judul:* ${m.judul}`,
    `• *Jenis:* ${m.meetingTypeName}`,
    `• *Tingkat:* ${m.tingkat}${m.villageName && m.villageName !== 'SEMUA' ? ` (${m.villageName})` : ''}`,
    `• *Tanggal:* ${m.tanggal}`,
    `• *Waktu:* ${m.jamMulai}${m.jamSelesai ? ` - ${m.jamSelesai}` : ''} WIB`,
    `• *Lokasi:* ${m.lokasi}`,
    `• *Pimpinan Rapat:* ${m.pimpinanNama || '-'}`,
  ];
  if (m.ringkasanAgenda) {
    lines.push(`• *Agenda:* ${m.ringkasanAgenda}`);
  }
  if (params.checkInUrl) {
    lines.push('', `Absensi Digital / Konfirmasi Kehadiran:`, params.checkInUrl);
  }
  lines.push('', 'Salam Solidaritas!', 'PSI DPC Kecamatan Cikupa');
  return lines.join('\n');
}

export function buildWhatsAppLink(phone: string, text: string): string {
  const digits = String(phone ?? '').replace(/\D/g, '');
  let normalized = digits;
  if (normalized.startsWith('0')) normalized = `62${normalized.slice(1)}`;
  const encoded = encodeURIComponent(text);
  return normalized ? `https://wa.me/${normalized}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export async function hashEmailForInviteId(email: string): Promise<string> {
  const normalized = email.trim().toLowerCase();
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = new TextEncoder().encode(normalized);
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Deterministic fallback (non-browser edge)
  let h = 2166136261;
  for (let i = 0; i < normalized.length; i++) {
    h ^= normalized.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `inv_${(h >>> 0).toString(16)}`;
}

// Explicit admin-triggered structural default seed (zero fake meetings, zero fake people).
export function buildCikupaOrgStructureSeed(): Array<Omit<OrganizationDoc, 'createdAt' | 'updatedAt'>> {
  const dpc: Omit<OrganizationDoc, 'createdAt' | 'updatedAt'> = {
    id: 'ORG_DPC_CIKUPA',
    kode: 'DPC-CKP',
    nama: 'DPC PSI Kecamatan Cikupa',
    tipe: 'DPC',
    parentId: '',
    villageCode: '',
    villageName: 'SEMUA',
    alamatSekretariat: 'Kecamatan Cikupa, Kabupaten Tangerang',
    noKontak: '',
    keterangan: 'Dewan Pengurus Cabang PSI Kecamatan Cikupa',
    status: 'Aktif',
    sortOrder: 1,
  };

  const dprts: Array<Omit<OrganizationDoc, 'createdAt' | 'updatedAt'>> = OFFICIAL_VILLAGES.map((v, idx) => ({
    id: `ORG_DPRT_${v.kode}`,
    kode: `DPRT-${v.kode}`,
    nama: `DPRt PSI ${v.nama}`,
    tipe: 'DPRt',
    parentId: 'ORG_DPC_CIKUPA',
    villageCode: v.kode,
    villageName: v.nama,
    alamatSekretariat: `Desa/Kelurahan ${v.nama}, Kecamatan Cikupa`,
    noKontak: '',
    keterangan: `Dewan Pengurus Ranting tingkat ${v.nama}`,
    status: 'Aktif',
    sortOrder: 10 + idx,
  }));

  return [dpc, ...dprts];
}

export function buildDefaultMeetingTypesSeed(): Array<Omit<MeetingTypeDoc, 'createdAt' | 'updatedAt'>> {
  return DEFAULT_MEETING_TYPES.map((t) => ({
    id: `MT_${t.code.replace(/-/g, '_')}`,
    code: t.code,
    name: t.name,
    level: t.level,
    description: t.description,
    status: 'Aktif',
  }));
}

export function buildDefaultPositionsSeed(): Array<Omit<OrgPositionDoc, 'createdAt' | 'updatedAt'>> {
  return [
    { id: 'POS_KETUA_DPC', kode: 'DPC-01', namaJabatan: 'Ketua DPC', tipeOrganisasi: 'DPC', levelUrutan: 1, atasanJabatan: 'DPD Kabupaten Tangerang', deskripsiTugas: 'Pimpinan tertinggi organisasi tingkat kecamatan.', status: 'Aktif' },
    { id: 'POS_SEKRETARIS_DPC', kode: 'DPC-02', namaJabatan: 'Sekretaris DPC', tipeOrganisasi: 'DPC', levelUrutan: 2, atasanJabatan: 'Ketua DPC', deskripsiTugas: 'Pengelolaan administrasi, rapat, notulen, dan arsip organisasi.', status: 'Aktif' },
    { id: 'POS_BENDAHARA_DPC', kode: 'DPC-03', namaJabatan: 'Bendahara DPC', tipeOrganisasi: 'DPC', levelUrutan: 3, atasanJabatan: 'Ketua DPC', deskripsiTugas: 'Pengelolaan keuangan dan pelaporan anggaran organisasi.', status: 'Aktif' },
    { id: 'POS_KOORD_BIDANG', kode: 'BID-01', namaJabatan: 'Koordinator Bidang / Divisi', tipeOrganisasi: 'Divisi / Bidang', levelUrutan: 4, atasanJabatan: 'Ketua DPC', deskripsiTugas: 'Mengkoordinasikan pelaksanaan program pada bidang terkait.', status: 'Aktif' },
    { id: 'POS_KETUA_DPRT', kode: 'DPRT-01', namaJabatan: 'Ketua DPRt', tipeOrganisasi: 'DPRt', levelUrutan: 5, atasanJabatan: 'Ketua DPC', deskripsiTugas: 'Memimpin koordinasi dan konsolidasi tingkat desa/kelurahan.', status: 'Aktif' },
    { id: 'POS_SEKRETARIS_DPRT', kode: 'DPRT-02', namaJabatan: 'Sekretaris DPRt', tipeOrganisasi: 'DPRt', levelUrutan: 6, atasanJabatan: 'Ketua DPRt', deskripsiTugas: 'Administrasi, undangan, absensi, dan notulen rapat DPRt.', status: 'Aktif' },
    { id: 'POS_ADMIN_DPRT', kode: 'DPRT-03', namaJabatan: 'Administrator DPRt', tipeOrganisasi: 'DPRt', levelUrutan: 7, atasanJabatan: 'Ketua DPRt', deskripsiTugas: 'Pengelolaan data struktur dan pelaporan digital DPRt.', status: 'Aktif' },
    { id: 'POS_KOORD_WIL', kode: 'UNIT-01', namaJabatan: 'Koordinator Wilayah / Unit Kerja', tipeOrganisasi: 'Koordinator Wilayah / Unit Kerja', levelUrutan: 8, atasanJabatan: 'Ketua DPRt', deskripsiTugas: 'Mengawal konsolidasi di tingkat RW/RT atau unit kerja.', status: 'Aktif' },
    { id: 'POS_PELAKSANA', kode: 'ANG-01', namaJabatan: 'Anggota / Pengurus Pelaksana', tipeOrganisasi: 'Anggota & Pelaksana', levelUrutan: 9, atasanJabatan: 'Koordinator Wilayah / Unit Kerja', deskripsiTugas: 'Melaksanakan kegiatan dan tindak lanjut keputusan rapat.', status: 'Aktif' },
  ];
}
