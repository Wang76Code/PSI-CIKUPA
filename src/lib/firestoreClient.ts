import type { User } from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  documentId,
  getAggregateFromServer,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  sum,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { DocumentSnapshot, QueryConstraint } from 'firebase/firestore';
import {
  CURRENT_ELECTION_SCHEMA_VERSION,
  ELECTION_LIMITS,
  NATIONAL_SCOPE_CODE,
  buildAncestorCodes,
  buildCikupaRegionSeed,
  cleanText,
  formatTpsName,
  hasNationalScope,
  isBootstrapAdminEmail,
  normalizeElectionCode,
  slugifyDocId,
  validateCandidatePayload,
  validateDapilPayload,
  validateElectionUserPayload,
  validateInvitePayload,
  validatePartyPayload,
  validatePeriodPayload,
  validateRegionPayload,
  validateTpsPayload,
} from '../shared/electionSchema';
import type {
  ActiveStatus,
  AuditModule,
  CandidateDoc,
  DapilDoc,
  ElectionAuditLogDoc,
  ElectionInviteDoc,
  ElectionPeriodDoc,
  ElectionRole,
  ElectionUserDoc,
  PartyDoc,
  RegionDoc,
  SchemaMigrationDoc,
  ScopeLevel,
  TpsDoc,
} from '../shared/electionSchema';
import { FIREBASE_DATABASE_ID, FIREBASE_PROJECT_ID, auth, db } from './firebase';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: Array<{
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function formatUserFriendlyFirestoreError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Terjadi kesalahan.');
  let msg = raw;
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed?.error) msg = parsed.error;
  } catch {
    // not JSON
  }
  const lower = msg.toLowerCase();
  if (lower.includes('free daily') && lower.includes('free tier database')) {
    return `Kuota harian database Firestore paket gratis tercapai. Kuota direset besok (tengah malam Pasifik) atau tingkatkan paket di https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/firestore/databases/${FIREBASE_DATABASE_ID}/data?openUpgradeDialog=true`;
  }
  if (lower.includes('quota exceeded') || lower.includes('resource-exhausted')) {
    return 'Kuota harian database Firestore sementara tercapai. Silakan coba kembali besok setelah kuota direset (tengah malam waktu Pasifik).';
  }
  if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
    return 'Izin ditolak oleh aturan keamanan database Pemilu. Pastikan akun Anda aktif, email terverifikasi, dan memiliki peran/wilayah yang sesuai.';
  }
  if (lower.includes('failed-precondition') || lower.includes('requires an index')) {
    return 'Query memerlukan indeks database yang belum aktif. Coba kurangi kombinasi filter atau hubungi administrator.';
  }
  if (lower.includes('unavailable') || lower.includes('offline')) {
    return 'Koneksi ke database Pemilu sedang terganggu. Periksa jaringan internet Anda lalu coba lagi.';
  }
  return msg;
}

function isPermissionDenied(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String((err as { code?: unknown }).code ?? '') : '';
  const message = err instanceof Error ? err.message.toLowerCase() : '';
  return code === 'permission-denied' || message.includes('permission-denied') || message.includes('insufficient permissions');
}

function tsToIso(val: unknown): string {
  if (!val) return '';
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: unknown }).toDate === 'function') {
    try {
      return (val as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return '';
    }
  }
  return typeof val === 'string' ? val : '';
}

function randomId(prefix: string): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}-${Date.now()}-${hex}`.slice(0, ELECTION_LIMITS.MAX_ID);
}

export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text.trim().toLowerCase());
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface ActorContext {
  uid: string;
  email: string;
  role: string;
}

function makeActor(profile: ElectionUserDoc): ActorContext {
  return { uid: profile.uid, email: profile.email, role: profile.role };
}

export async function recordElectionAudit(
  actor: ActorContext,
  modul: AuditModule,
  aksi: string,
  targetId: string,
  ringkasan: string,
  electionPeriodId = '',
): Promise<void> {
  const logId = randomId('LOG');
  const path = `election_audit_logs/${logId}`;
  try {
    await setDoc(doc(db, 'election_audit_logs', logId), {
      actorUid: actor.uid,
      actorEmail: cleanText(actor.email, ELECTION_LIMITS.MAX_EMAIL),
      actorRole: cleanText(actor.role, ELECTION_LIMITS.MAX_SHORT),
      modul,
      aksi: cleanText(aksi.toUpperCase(), ELECTION_LIMITS.MAX_CODE),
      targetId: cleanText(targetId, ELECTION_LIMITS.MAX_ID),
      ringkasan: cleanText(ringkasan, ELECTION_LIMITS.MAX_SUMMARY),
      electionPeriodId: cleanText(electionPeriodId, ELECTION_LIMITS.MAX_ID),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export interface CursorPage<T> {
  items: T[];
  lastDoc: DocumentSnapshot | null;
  hasMore: boolean;
}

// ---------------------------------------------------------------------------
// Auth Access & Onboarding
// ---------------------------------------------------------------------------
export interface ElectionAccessState {
  profile: ElectionUserDoc | null;
  pendingInvite: ElectionInviteDoc | null;
  isBootstrapCandidate: boolean;
}

function mapUserDoc(snap: DocumentSnapshot): ElectionUserDoc {
  const d = snap.data() as Record<string, unknown>;
  return {
    id: snap.id,
    uid: String(d.uid ?? snap.id),
    email: String(d.email ?? ''),
    emailLower: String(d.emailLower ?? ''),
    namaLengkap: String(d.namaLengkap ?? ''),
    role: d.role as ElectionRole,
    scopeLevel: d.scopeLevel as ScopeLevel,
    scopeCode: String(d.scopeCode ?? ''),
    scopeName: String(d.scopeName ?? ''),
    tpsId: String(d.tpsId ?? ''),
    status: d.status as ActiveStatus,
    inviteId: String(d.inviteId ?? ''),
    updatedByUid: String(d.updatedByUid ?? ''),
    createdAt: tsToIso(d.createdAt),
    updatedAt: tsToIso(d.updatedAt),
  };
}

function mapInviteDoc(snap: DocumentSnapshot): ElectionInviteDoc {
  const d = snap.data() as Record<string, unknown>;
  return {
    id: snap.id,
    email: String(d.email ?? ''),
    emailLower: String(d.emailLower ?? ''),
    namaLengkap: String(d.namaLengkap ?? ''),
    role: d.role as ElectionRole,
    scopeLevel: d.scopeLevel as ScopeLevel,
    scopeCode: String(d.scopeCode ?? ''),
    scopeName: String(d.scopeName ?? ''),
    tpsId: String(d.tpsId ?? ''),
    status: d.status as ElectionInviteDoc['status'],
    invitedByUid: String(d.invitedByUid ?? ''),
    invitedByEmail: String(d.invitedByEmail ?? ''),
    claimedByUid: String(d.claimedByUid ?? ''),
    createdAt: tsToIso(d.createdAt),
    updatedAt: tsToIso(d.updatedAt),
  };
}

export async function loadMyElectionAccess(user: User): Promise<ElectionAccessState> {
  if (!user.emailVerified || !user.email) {
    return { profile: null, pendingInvite: null, isBootstrapCandidate: false };
  }
  const userPath = `election_users/${user.uid}`;
  let profile: ElectionUserDoc | null = null;
  try {
    const snap = await getDoc(doc(db, 'election_users', user.uid));
    if (snap.exists()) {
      profile = mapUserDoc(snap);
    }
  } catch (err) {
    if (!isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.GET, userPath);
    }
  }

  if (profile) {
    return { profile, pendingInvite: null, isBootstrapCandidate: false };
  }

  let pendingInvite: ElectionInviteDoc | null = null;
  const inviteId = await sha256Hex(user.email);
  try {
    const invSnap = await getDoc(doc(db, 'election_invites', inviteId));
    if (invSnap.exists()) {
      const inv = mapInviteDoc(invSnap);
      if (inv.status === 'Menunggu') {
        pendingInvite = inv;
      }
    }
  } catch (err) {
    // Non-existent invite docs intentionally trigger permission-denied to prevent email probing.
    if (!isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.GET, `election_invites/${inviteId}`);
    }
  }

  return {
    profile: null,
    pendingInvite,
    isBootstrapCandidate: isBootstrapAdminEmail(user.email),
  };
}

export async function bootstrapSuperAdminProfile(user: User, namaOverride?: string): Promise<ElectionUserDoc> {
  if (!user.email || !user.emailVerified || !isBootstrapAdminEmail(user.email)) {
    throw new Error('Akun ini tidak berhak melakukan inisialisasi Super Administrator.');
  }
  const email = user.email.trim();
  const payload = {
    uid: user.uid,
    email,
    emailLower: email.toLowerCase(),
    namaLengkap: cleanText(namaOverride || user.displayName || 'Super Administrator', ELECTION_LIMITS.MAX_NAME),
    role: 'SUPER ADMINISTRATOR' as const,
    scopeLevel: 'NASIONAL' as const,
    scopeCode: NATIONAL_SCOPE_CODE,
    scopeName: 'Nasional (Semua Wilayah)',
    tpsId: '',
    status: 'Aktif' as const,
    inviteId: '',
    updatedByUid: user.uid,
  };
  const errMsg = validateElectionUserPayload(payload);
  if (errMsg) throw new Error(errMsg);

  const userPath = `election_users/${user.uid}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'election_users', user.uid), {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const logId = randomId('LOG');
    batch.set(doc(db, 'election_audit_logs', logId), {
      actorUid: user.uid,
      actorEmail: email,
      actorRole: 'SUPER ADMINISTRATOR',
      modul: 'AKSES',
      aksi: 'AKTIVASI_AKSES',
      targetId: user.uid,
      ringkasan: `Inisialisasi Super Administrator awal (${email}).`,
      electionPeriodId: '',
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return { id: user.uid, ...payload };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userPath);
  }
}

export async function claimElectionInvite(
  user: User,
  invite: ElectionInviteDoc,
  namaLengkapInput: string,
): Promise<ElectionUserDoc> {
  if (!user.email || !user.emailVerified) {
    throw new Error('Email Google Anda harus terverifikasi sebelum mengaktifkan akses.');
  }
  const email = user.email.trim();
  if (email.toLowerCase() !== invite.emailLower) {
    throw new Error('Email akun Google tidak cocok dengan undangan.');
  }
  const payload = {
    uid: user.uid,
    email,
    emailLower: email.toLowerCase(),
    namaLengkap: cleanText(namaLengkapInput || invite.namaLengkap || user.displayName || 'Pengguna', ELECTION_LIMITS.MAX_NAME),
    role: invite.role,
    scopeLevel: invite.scopeLevel,
    scopeCode: invite.scopeCode,
    scopeName: invite.scopeName,
    tpsId: invite.tpsId,
    status: 'Aktif' as const,
    inviteId: invite.id,
    updatedByUid: user.uid,
  };
  const errMsg = validateElectionUserPayload(payload);
  if (errMsg) throw new Error(errMsg);

  const userPath = `election_users/${user.uid}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'election_users', user.uid), {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'election_invites', invite.id), {
      status: 'Diterima',
      claimedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
    const logId = randomId('LOG');
    batch.set(doc(db, 'election_audit_logs', logId), {
      actorUid: user.uid,
      actorEmail: email,
      actorRole: invite.role,
      modul: 'AKSES',
      aksi: 'AKTIVASI_AKSES',
      targetId: user.uid,
      ringkasan: `Aktivasi undangan akses sebagai ${invite.role} (${invite.scopeLevel}: ${invite.scopeName}).`,
      electionPeriodId: '',
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return { id: user.uid, ...payload };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userPath);
  }
}

// ---------------------------------------------------------------------------
// Election Users & Invites Management (Admin only)
// ---------------------------------------------------------------------------
export async function listElectionUsers(pageSize = 50, cursor: DocumentSnapshot | null = null): Promise<CursorPage<ElectionUserDoc>> {
  const path = 'election_users';
  try {
    const constraints: QueryConstraint[] = [orderBy(documentId()), limit(pageSize + 1)];
    if (cursor) constraints.push(startAfter(cursor));
    const snap = await getDocs(query(collection(db, path), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      items: docs.map(mapUserDoc).sort((a, b) => a.namaLengkap.localeCompare(b.namaLengkap, 'id')),
      lastDoc: docs[docs.length - 1] ?? null,
      hasMore,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function updateElectionUser(
  actor: ElectionUserDoc,
  targetUid: string,
  updates: {
    namaLengkap: string;
    role: ElectionRole;
    scopeLevel: ScopeLevel;
    scopeCode: string;
    scopeName: string;
    tpsId: string;
    status: ActiveStatus;
  },
): Promise<void> {
  const path = `election_users/${targetUid}`;
  const scopeCode = updates.scopeLevel === 'NASIONAL' ? NATIONAL_SCOPE_CODE : normalizeElectionCode(updates.scopeCode);
  const scopeName = updates.scopeLevel === 'NASIONAL'
    ? 'Nasional (Semua Wilayah)'
    : cleanText(updates.scopeName || scopeCode, ELECTION_LIMITS.MAX_NAME);
  try {
    await updateDoc(doc(db, 'election_users', targetUid), {
      namaLengkap: cleanText(updates.namaLengkap, ELECTION_LIMITS.MAX_NAME),
      role: updates.role,
      scopeLevel: updates.scopeLevel,
      scopeCode,
      scopeName,
      tpsId: cleanText(updates.tpsId, ELECTION_LIMITS.MAX_ID),
      status: updates.status,
      updatedByUid: actor.uid,
      updatedAt: serverTimestamp(),
    });
    await recordElectionAudit(
      makeActor(actor),
      'AKSES',
      'UBAH',
      targetUid,
      `Ubah akses ${updates.namaLengkap}: ${updates.role} · ${updates.scopeLevel} (${scopeName}) · ${updates.status}.`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function listElectionInvites(pageSize = 50, cursor: DocumentSnapshot | null = null): Promise<CursorPage<ElectionInviteDoc>> {
  const path = 'election_invites';
  try {
    const constraints: QueryConstraint[] = [orderBy(documentId()), limit(pageSize + 1)];
    if (cursor) constraints.push(startAfter(cursor));
    const snap = await getDocs(query(collection(db, path), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      items: docs.map(mapInviteDoc).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')),
      lastDoc: docs[docs.length - 1] ?? null,
      hasMore,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createOrUpdateElectionInvite(
  actor: ElectionUserDoc,
  input: {
    email: string;
    namaLengkap: string;
    role: ElectionRole;
    scopeLevel: ScopeLevel;
    scopeCode: string;
    scopeName: string;
    tpsId: string;
  },
): Promise<string> {
  const email = cleanText(input.email, ELECTION_LIMITS.MAX_EMAIL);
  const emailLower = email.toLowerCase();
  const inviteId = await sha256Hex(emailLower);
  const scopeCode = input.scopeLevel === 'NASIONAL' ? NATIONAL_SCOPE_CODE : normalizeElectionCode(input.scopeCode);
  const scopeName = input.scopeLevel === 'NASIONAL'
    ? 'Nasional (Semua Wilayah)'
    : cleanText(input.scopeName || scopeCode, ELECTION_LIMITS.MAX_NAME);

  const payload = {
    email,
    emailLower,
    namaLengkap: cleanText(input.namaLengkap, ELECTION_LIMITS.MAX_NAME),
    role: input.role,
    scopeLevel: input.scopeLevel,
    scopeCode,
    scopeName,
    tpsId: cleanText(input.tpsId, ELECTION_LIMITS.MAX_ID),
    status: 'Menunggu' as const,
    invitedByUid: actor.uid,
    invitedByEmail: actor.email,
    claimedByUid: '',
  };
  const errMsg = validateInvitePayload(payload);
  if (errMsg) throw new Error(errMsg);

  const path = `election_invites/${inviteId}`;
  try {
    const existing = await getDoc(doc(db, 'election_invites', inviteId));
    if (existing.exists()) {
      const prev = mapInviteDoc(existing);
      if (prev.status === 'Diterima') {
        throw new Error('Email ini sudah menerima undangan dan aktif. Ubah perannya pada tab Pengguna Aktif.');
      }
      await updateDoc(doc(db, 'election_invites', inviteId), {
        namaLengkap: payload.namaLengkap,
        role: payload.role,
        scopeLevel: payload.scopeLevel,
        scopeCode: payload.scopeCode,
        scopeName: payload.scopeName,
        tpsId: payload.tpsId,
        status: 'Menunggu',
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'election_invites', inviteId), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await recordElectionAudit(
      makeActor(actor),
      'AKSES',
      'BUAT',
      inviteId,
      `Buat/perbarui undangan ${emailLower} sebagai ${payload.role} (${payload.scopeLevel}: ${payload.scopeName}).`,
    );
    return inviteId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function revokeElectionInvite(actor: ElectionUserDoc, invite: ElectionInviteDoc): Promise<void> {
  const path = `election_invites/${invite.id}`;
  try {
    await updateDoc(doc(db, 'election_invites', invite.id), {
      status: 'Dicabut',
      updatedAt: serverTimestamp(),
    });
    await recordElectionAudit(
      makeActor(actor),
      'AKSES',
      'UBAH',
      invite.id,
      `Cabut undangan akses untuk ${invite.emailLower} (${invite.role}).`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ---------------------------------------------------------------------------
// Schema Migrations
// ---------------------------------------------------------------------------
export async function listMigrations(): Promise<SchemaMigrationDoc[]> {
  const path = 'schema_migrations';
  try {
    const snap = await getDocs(query(collection(db, path), orderBy(documentId()), limit(50)));
    return snap.docs.map((s) => {
      const d = s.data() as Record<string, unknown>;
      return {
        id: s.id,
        version: String(d.version ?? ''),
        name: String(d.name ?? ''),
        description: String(d.description ?? ''),
        status: d.status as SchemaMigrationDoc['status'],
        appliedByUid: String(d.appliedByUid ?? ''),
        appliedByEmail: String(d.appliedByEmail ?? ''),
        rollbackNotes: String(d.rollbackNotes ?? ''),
        createdAt: tsToIso(d.createdAt),
        updatedAt: tsToIso(d.updatedAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function recordInitialMigration(actor: ElectionUserDoc): Promise<void> {
  const migId = slugifyDocId('MIG', CURRENT_ELECTION_SCHEMA_VERSION);
  const path = `schema_migrations/${migId}`;
  try {
    const existing = await getDoc(doc(db, 'schema_migrations', migId));
    if (existing.exists()) {
      await updateDoc(doc(db, 'schema_migrations', migId), {
        status: 'Terpasang',
        rollbackNotes: 'Rollback aman: seluruh data SIMO lama berada di Google Sheets terpisah. Untuk membatalkan v1, unduh backup JSON terlebih dahulu lalu nonaktifkan koleksi Firestore pemilu.',
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'schema_migrations', migId), {
        version: CURRENT_ELECTION_SCHEMA_VERSION,
        name: 'Gelombang 1 — Pondasi RBAC 12 Role & Master Data Pemilu',
        description: 'Menambahkan 10 koleksi Firestore terisolasi (schema_migrations, election_users, election_invites, election_periods, regions, dapils, tps, parties, candidates, election_audit_logs) tanpa mengubah Google Sheets lama.',
        status: 'Terpasang',
        appliedByUid: actor.uid,
        appliedByEmail: actor.email,
        rollbackNotes: 'Rollback aman: seluruh data SIMO lama berada di Google Sheets terpisah. Unduh backup JSON sebelum menghapus atau memulihkan koleksi pemilu.',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await recordElectionAudit(
      makeActor(actor),
      'SKEMA',
      'MIGRASI',
      migId,
      `Catat migrasi skema ${CURRENT_ELECTION_SCHEMA_VERSION} (Terpasang).`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// ---------------------------------------------------------------------------
// Election Periods
// ---------------------------------------------------------------------------
function mapPeriodDoc(snap: DocumentSnapshot): ElectionPeriodDoc {
  const d = snap.data() as Record<string, unknown>;
  return {
    id: snap.id,
    kode: String(d.kode ?? ''),
    nama: String(d.nama ?? ''),
    tahun: Number(d.tahun ?? 0),
    status: d.status as ElectionPeriodDoc['status'],
    jenisPemilihan: Array.isArray(d.jenisPemilihan) ? (d.jenisPemilihan as ElectionPeriodDoc['jenisPemilihan']) : [],
    tanggalPemungutan: String(d.tanggalPemungutan ?? ''),
    catatan: String(d.catatan ?? ''),
    createdByUid: String(d.createdByUid ?? ''),
    createdAt: tsToIso(d.createdAt),
    updatedAt: tsToIso(d.updatedAt),
  };
}

export async function listPeriods(): Promise<ElectionPeriodDoc[]> {
  const path = 'election_periods';
  try {
    const snap = await getDocs(query(collection(db, path), orderBy(documentId()), limit(50)));
    return snap.docs.map(mapPeriodDoc).sort((a, b) => b.tahun - a.tahun || a.nama.localeCompare(b.nama, 'id'));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function savePeriod(
  actor: ElectionUserDoc,
  input: Omit<ElectionPeriodDoc, 'id' | 'createdByUid' | 'createdAt' | 'updatedAt'>,
  existingId?: string,
): Promise<string> {
  const kode = normalizeElectionCode(input.kode);
  const id = existingId || slugifyDocId(kode);
  const payload = {
    kode,
    nama: cleanText(input.nama, ELECTION_LIMITS.MAX_NAME),
    tahun: Math.trunc(Number(input.tahun)),
    status: input.status,
    jenisPemilihan: [...new Set(input.jenisPemilihan)].slice(0, 3),
    tanggalPemungutan: cleanText(input.tanggalPemungutan, 10),
    catatan: cleanText(input.catatan, ELECTION_LIMITS.MAX_NOTES),
    createdByUid: actor.uid,
  };
  const errMsg = validatePeriodPayload(payload);
  if (errMsg) throw new Error(errMsg);

  const path = `election_periods/${id}`;
  try {
    if (existingId) {
      await updateDoc(doc(db, 'election_periods', id), {
        kode: payload.kode,
        nama: payload.nama,
        tahun: payload.tahun,
        status: payload.status,
        jenisPemilihan: payload.jenisPemilihan,
        tanggalPemungutan: payload.tanggalPemungutan,
        catatan: payload.catatan,
        updatedAt: serverTimestamp(),
      });
    } else {
      const check = await getDoc(doc(db, 'election_periods', id));
      if (check.exists()) throw new Error(`Periode dengan kode "${kode}" sudah ada.`);
      await setDoc(doc(db, 'election_periods', id), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await recordElectionAudit(
      makeActor(actor),
      'PERIODE',
      existingId ? 'UBAH' : 'BUAT',
      id,
      `${existingId ? 'Perbarui' : 'Tambah'} periode "${payload.nama}" (${payload.tahun}, ${payload.status}).`,
      id,
    );
    return id;
  } catch (err) {
    handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deletePeriod(actor: ElectionUserDoc, period: ElectionPeriodDoc): Promise<void> {
  const path = `election_periods/${period.id}`;
  try {
    await deleteDoc(doc(db, 'election_periods', period.id));
    await recordElectionAudit(makeActor(actor), 'PERIODE', 'HAPUS', period.id, `Hapus periode "${period.nama}" (${period.kode}).`, period.id);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Regions (5 administrative levels per election period)
// ---------------------------------------------------------------------------
function mapRegionDoc(snap: DocumentSnapshot): RegionDoc {
  const d = snap.data() as Record<string, unknown>;
  return {
    id: snap.id,
    electionPeriodId: String(d.electionPeriodId ?? ''),
    kode: String(d.kode ?? ''),
    nama: String(d.nama ?? ''),
    level: d.level as RegionDoc['level'],
    parentCode: String(d.parentCode ?? ''),
    parentName: String(d.parentName ?? ''),
    ancestorCodes: Array.isArray(d.ancestorCodes) ? d.ancestorCodes.map(String) : [NATIONAL_SCOPE_CODE],
    kodeDesaSimo: String(d.kodeDesaSimo ?? ''),
    catatan: String(d.catatan ?? ''),
    createdByUid: String(d.createdByUid ?? ''),
    createdAt: tsToIso(d.createdAt),
    updatedAt: tsToIso(d.updatedAt),
  };
}

const LEVEL_ORDER: Record<RegionDoc['level'], number> = {
  NEGARA: 1,
  PROVINSI: 2,
  KAB_KOTA: 3,
  KECAMATAN: 4,
  DESA: 5,
};

export async function listRegions(
  profile: ElectionUserDoc,
  periodId: string,
  maxRows = 500,
): Promise<RegionDoc[]> {
  const path = 'regions';
  try {
    const constraints: QueryConstraint[] = [];
    if (hasNationalScope(profile)) {
      constraints.push(where('electionPeriodId', '==', periodId));
    } else {
      constraints.push(where('ancestorCodes', 'array-contains', profile.scopeCode));
    }
    constraints.push(orderBy(documentId()), limit(maxRows));
    const snap = await getDocs(query(collection(db, path), ...constraints));
    return snap.docs
      .map(mapRegionDoc)
      .filter((r) => r.electionPeriodId === periodId)
      .sort((a, b) => (LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]) || a.kode.localeCompare(b.kode, 'id'));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveRegion(
  actor: ElectionUserDoc,
  input: Omit<RegionDoc, 'id' | 'createdByUid' | 'createdAt' | 'updatedAt'>,
  existingId?: string,
): Promise<string> {
  const kode = normalizeElectionCode(input.kode);
  const parentCode = input.level === 'NEGARA' ? '' : normalizeElectionCode(input.parentCode);
  const id = existingId || slugifyDocId(input.electionPeriodId, kode);
  const payload = {
    electionPeriodId: input.electionPeriodId,
    kode,
    nama: cleanText(input.nama, ELECTION_LIMITS.MAX_NAME),
    level: input.level,
    parentCode,
    parentName: input.level === 'NEGARA' ? '' : cleanText(input.parentName, ELECTION_LIMITS.MAX_NAME),
    ancestorCodes: buildAncestorCodes([...input.ancestorCodes, kode]),
    kodeDesaSimo: cleanText(input.kodeDesaSimo.toUpperCase(), 20),
    catatan: cleanText(input.catatan, ELECTION_LIMITS.MAX_NOTES),
    createdByUid: actor.uid,
  };
  const errMsg = validateRegionPayload(payload);
  if (errMsg) throw new Error(errMsg);

  const path = `regions/${id}`;
  try {
    if (existingId) {
      await updateDoc(doc(db, 'regions', id), {
        kode: payload.kode,
        nama: payload.nama,
        level: payload.level,
        parentCode: payload.parentCode,
        parentName: payload.parentName,
        ancestorCodes: payload.ancestorCodes,
        kodeDesaSimo: payload.kodeDesaSimo,
        catatan: payload.catatan,
        updatedAt: serverTimestamp(),
      });
    } else {
      const check = await getDoc(doc(db, 'regions', id));
      if (check.exists()) throw new Error(`Wilayah dengan kode "${kode}" sudah ada pada periode ini.`);
      await setDoc(doc(db, 'regions', id), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await recordElectionAudit(
      makeActor(actor),
      'WILAYAH',
      existingId ? 'UBAH' : 'BUAT',
      id,
      `${existingId ? 'Perbarui' : 'Tambah'} wilayah ${payload.level}: ${payload.nama} (${payload.kode}).`,
      payload.electionPeriodId,
    );
    return id;
  } catch (err) {
    handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteRegion(actor: ElectionUserDoc, region: RegionDoc): Promise<void> {
  const path = `regions/${region.id}`;
  try {
    await deleteDoc(doc(db, 'regions', region.id));
    await recordElectionAudit(
      makeActor(actor),
      'WILAYAH',
      'HAPUS',
      region.id,
      `Hapus wilayah ${region.level}: ${region.nama} (${region.kode}).`,
      region.electionPeriodId,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function batchUpsertRegions(
  actor: ElectionUserDoc,
  periodId: string,
  items: Array<{ id: string; data: Omit<RegionDoc, 'id' | 'createdAt' | 'updatedAt'> }>,
  existingIds: Set<string>,
  aksi: 'INISIALISASI' | 'IMPORT',
): Promise<{ created: number; updated: number }> {
  let created = 0;
  let updated = 0;
  const CHUNK = 400;
  try {
    for (let i = 0; i < items.length; i += CHUNK) {
      const slice = items.slice(i, i + CHUNK);
      const batch = writeBatch(db);
      for (const item of slice) {
        const ref = doc(db, 'regions', item.id);
        if (existingIds.has(item.id)) {
          batch.update(ref, {
            kode: item.data.kode,
            nama: item.data.nama,
            level: item.data.level,
            parentCode: item.data.parentCode,
            parentName: item.data.parentName,
            ancestorCodes: item.data.ancestorCodes,
            kodeDesaSimo: item.data.kodeDesaSimo,
            catatan: item.data.catatan,
            updatedAt: serverTimestamp(),
          });
          updated += 1;
        } else {
          batch.set(ref, {
            ...item.data,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          created += 1;
        }
      }
      await batch.commit();
    }
    await recordElectionAudit(
      makeActor(actor),
      'WILAYAH',
      aksi,
      periodId,
      `${aksi === 'INISIALISASI' ? 'Inisialisasi 14 desa resmi Cikupa' : 'Import wilayah'}: ${created} baru, ${updated} diperbarui.`,
      periodId,
    );
    return { created, updated };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'regions');
  }
}

export async function seedCikupaRegions(
  actor: ElectionUserDoc,
  periodId: string,
  existingIds: Set<string>,
): Promise<{ created: number; updated: number }> {
  const seed = buildCikupaRegionSeed(periodId, actor.uid);
  return batchUpsertRegions(actor, periodId, seed, existingIds, 'INISIALISASI');
}

// ---------------------------------------------------------------------------
// Dapils
// ---------------------------------------------------------------------------
function mapDapilDoc(snap: DocumentSnapshot): DapilDoc {
  const d = snap.data() as Record<string, unknown>;
  return {
    id: snap.id,
    electionPeriodId: String(d.electionPeriodId ?? ''),
    kode: String(d.kode ?? ''),
    nama: String(d.nama ?? ''),
    jenisPemilihan: d.jenisPemilihan as DapilDoc['jenisPemilihan'],
    jumlahKursi: Number(d.jumlahKursi ?? 0),
    wilayahCodes: Array.isArray(d.wilayahCodes) ? d.wilayahCodes.map(String) : [],
    wilayahRingkas: String(d.wilayahRingkas ?? ''),
    ancestorCodes: Array.isArray(d.ancestorCodes) ? d.ancestorCodes.map(String) : [NATIONAL_SCOPE_CODE],
    catatan: String(d.catatan ?? ''),
    createdByUid: String(d.createdByUid ?? ''),
    createdAt: tsToIso(d.createdAt),
    updatedAt: tsToIso(d.updatedAt),
  };
}

export async function listDapils(profile: ElectionUserDoc, periodId: string): Promise<DapilDoc[]> {
  const path = 'dapils';
  try {
    const constraints: QueryConstraint[] = [];
    if (hasNationalScope(profile)) {
      constraints.push(where('electionPeriodId', '==', periodId));
    } else {
      constraints.push(where('ancestorCodes', 'array-contains', profile.scopeCode));
    }
    constraints.push(orderBy(documentId()), limit(300));
    const snap = await getDocs(query(collection(db, path), ...constraints));
    return snap.docs
      .map(mapDapilDoc)
      .filter((d) => d.electionPeriodId === periodId)
      .sort((a, b) => a.jenisPemilihan.localeCompare(b.jenisPemilihan) || a.kode.localeCompare(b.kode, 'id'));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveDapil(
  actor: ElectionUserDoc,
  input: Omit<DapilDoc, 'id' | 'createdByUid' | 'createdAt' | 'updatedAt'>,
  existingId?: string,
): Promise<string> {
  const kode = normalizeElectionCode(input.kode);
  const id = existingId || slugifyDocId(input.electionPeriodId, input.jenisPemilihan, kode);
  const wilayahCodes = [...new Set(input.wilayahCodes.map((c) => normalizeElectionCode(c)).filter(Boolean))].slice(0, ELECTION_LIMITS.MAX_WILAYAH_CODES);
  const payload = {
    electionPeriodId: input.electionPeriodId,
    kode,
    nama: cleanText(input.nama, ELECTION_LIMITS.MAX_NAME),
    jenisPemilihan: input.jenisPemilihan,
    jumlahKursi: Math.trunc(Number(input.jumlahKursi)),
    wilayahCodes,
    wilayahRingkas: cleanText(input.wilayahRingkas || wilayahCodes.join(', '), ELECTION_LIMITS.MAX_ADDRESS),
    ancestorCodes: buildAncestorCodes([...input.ancestorCodes, kode]),
    catatan: cleanText(input.catatan, ELECTION_LIMITS.MAX_NOTES),
    createdByUid: actor.uid,
  };
  const errMsg = validateDapilPayload(payload);
  if (errMsg) throw new Error(errMsg);

  const path = `dapils/${id}`;
  try {
    if (existingId) {
      await updateDoc(doc(db, 'dapils', id), {
        kode: payload.kode,
        nama: payload.nama,
        jenisPemilihan: payload.jenisPemilihan,
        jumlahKursi: payload.jumlahKursi,
        wilayahCodes: payload.wilayahCodes,
        wilayahRingkas: payload.wilayahRingkas,
        ancestorCodes: payload.ancestorCodes,
        catatan: payload.catatan,
        updatedAt: serverTimestamp(),
      });
    } else {
      const check = await getDoc(doc(db, 'dapils', id));
      if (check.exists()) throw new Error(`Dapil dengan kode "${kode}" sudah ada.`);
      await setDoc(doc(db, 'dapils', id), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await recordElectionAudit(
      makeActor(actor),
      'DAPIL',
      existingId ? 'UBAH' : 'BUAT',
      id,
      `${existingId ? 'Perbarui' : 'Tambah'} dapil ${payload.nama} (${payload.jenisPemilihan}, ${payload.jumlahKursi} kursi).`,
      payload.electionPeriodId,
    );
    return id;
  } catch (err) {
    handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteDapil(actor: ElectionUserDoc, dapil: DapilDoc): Promise<void> {
  const path = `dapils/${dapil.id}`;
  try {
    await deleteDoc(doc(db, 'dapils', dapil.id));
    await recordElectionAudit(makeActor(actor), 'DAPIL', 'HAPUS', dapil.id, `Hapus dapil ${dapil.nama} (${dapil.kode}).`, dapil.electionPeriodId);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function batchUpsertDapils(
  actor: ElectionUserDoc,
  periodId: string,
  items: Array<{ id: string; data: Omit<DapilDoc, 'id' | 'createdAt' | 'updatedAt'> }>,
  existingIds: Set<string>,
): Promise<{ created: number; updated: number }> {
  let created = 0;
  let updated = 0;
  const CHUNK = 400;
  try {
    for (let i = 0; i < items.length; i += CHUNK) {
      const batch = writeBatch(db);
      for (const item of items.slice(i, i + CHUNK)) {
        const ref = doc(db, 'dapils', item.id);
        if (existingIds.has(item.id)) {
          batch.update(ref, {
            kode: item.data.kode,
            nama: item.data.nama,
            jenisPemilihan: item.data.jenisPemilihan,
            jumlahKursi: item.data.jumlahKursi,
            wilayahCodes: item.data.wilayahCodes,
            wilayahRingkas: item.data.wilayahRingkas,
            ancestorCodes: item.data.ancestorCodes,
            catatan: item.data.catatan,
            updatedAt: serverTimestamp(),
          });
          updated += 1;
        } else {
          batch.set(ref, { ...item.data, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
          created += 1;
        }
      }
      await batch.commit();
    }
    await recordElectionAudit(makeActor(actor), 'DAPIL', 'IMPORT', periodId, `Import dapil: ${created} baru, ${updated} diperbarui.`, periodId);
    return { created, updated };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'dapils');
  }
}

// ---------------------------------------------------------------------------
// TPS (cursor-paginated + aggregate KPIs)
// ---------------------------------------------------------------------------
function mapTpsDoc(snap: DocumentSnapshot): TpsDoc {
  const d = snap.data() as Record<string, unknown>;
  return {
    id: snap.id,
    electionPeriodId: String(d.electionPeriodId ?? ''),
    kode: String(d.kode ?? ''),
    nomorTps: Number(d.nomorTps ?? 0),
    namaTps: String(d.namaTps ?? ''),
    negaraCode: String(d.negaraCode ?? ''),
    provinsiCode: String(d.provinsiCode ?? ''),
    provinsiNama: String(d.provinsiNama ?? ''),
    kabKotaCode: String(d.kabKotaCode ?? ''),
    kabKotaNama: String(d.kabKotaNama ?? ''),
    kecamatanCode: String(d.kecamatanCode ?? ''),
    kecamatanNama: String(d.kecamatanNama ?? ''),
    desaCode: String(d.desaCode ?? ''),
    desaNama: String(d.desaNama ?? ''),
    dapilId: String(d.dapilId ?? ''),
    dapilCode: String(d.dapilCode ?? ''),
    dapilNama: String(d.dapilNama ?? ''),
    dpt: Number(d.dpt ?? 0),
    dptb: Number(d.dptb ?? 0),
    dpk: Number(d.dpk ?? 0),
    totalPemilih: Number(d.totalPemilih ?? 0),
    jumlahSaksiDibutuhkan: Number(d.jumlahSaksiDibutuhkan ?? 1),
    alamat: String(d.alamat ?? ''),
    status: d.status as ActiveStatus,
    ancestorCodes: Array.isArray(d.ancestorCodes) ? d.ancestorCodes.map(String) : [NATIONAL_SCOPE_CODE],
    createdByUid: String(d.createdByUid ?? ''),
    createdAt: tsToIso(d.createdAt),
    updatedAt: tsToIso(d.updatedAt),
  };
}

export interface TpsSummaryCounts {
  totalTps: number;
  totalDpt: number;
  totalDptb: number;
  totalDpk: number;
  totalPemilih: number;
  totalSaksi: number;
}

export async function getTpsSummaryCounts(
  profile: ElectionUserDoc,
  periodId: string,
): Promise<TpsSummaryCounts> {
  const path = 'tps';
  try {
    const baseFilter = hasNationalScope(profile)
      ? where('electionPeriodId', '==', periodId)
      : where('ancestorCodes', 'array-contains', profile.scopeCode);
    const q = query(collection(db, path), baseFilter);
    const [countSnap, aggSnap] = await Promise.all([
      getCountFromServer(q),
      getAggregateFromServer(q, {
        dpt: sum('dpt'),
        dptb: sum('dptb'),
        dpk: sum('dpk'),
        totalPemilih: sum('totalPemilih'),
        saksi: sum('jumlahSaksiDibutuhkan'),
      }),
    ]);
    const agg = aggSnap.data();
    return {
      totalTps: countSnap.data().count,
      totalDpt: Number(agg.dpt ?? 0),
      totalDptb: Number(agg.dptb ?? 0),
      totalDpk: Number(agg.dpk ?? 0),
      totalPemilih: Number(agg.totalPemilih ?? 0),
      totalSaksi: Number(agg.saksi ?? 0),
    };
  } catch (err) {
    // Fallback gracefully to zero if aggregate unsupported or permission-denied handled elsewhere
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
    return { totalTps: 0, totalDpt: 0, totalDptb: 0, totalDpk: 0, totalPemilih: 0, totalSaksi: 0 };
  }
}

export async function listTpsPage(
  profile: ElectionUserDoc,
  periodId: string,
  pageSize = 25,
  cursor: DocumentSnapshot | null = null,
): Promise<CursorPage<TpsDoc>> {
  const path = 'tps';
  try {
    const constraints: QueryConstraint[] = [];
    if (hasNationalScope(profile)) {
      constraints.push(where('electionPeriodId', '==', periodId));
    } else {
      constraints.push(where('ancestorCodes', 'array-contains', profile.scopeCode));
    }
    constraints.push(orderBy(documentId()), limit(pageSize + 1));
    if (cursor) constraints.push(startAfter(cursor));
    const snap = await getDocs(query(collection(db, path), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const items = docs
      .map(mapTpsDoc)
      .filter((t) => t.electionPeriodId === periodId);
    return {
      items,
      lastDoc: docs[docs.length - 1] ?? null,
      hasMore,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

// Bounded read for TPS recap (desa/kecamatan/dapil breakdown), export, and backup.
export async function listTpsBounded(
  profile: ElectionUserDoc,
  periodId: string,
  maxRows = 1500,
): Promise<{ items: TpsDoc[]; truncated: boolean }> {
  const path = 'tps';
  try {
    const constraints: QueryConstraint[] = [];
    if (hasNationalScope(profile)) {
      constraints.push(where('electionPeriodId', '==', periodId));
    } else {
      constraints.push(where('ancestorCodes', 'array-contains', profile.scopeCode));
    }
    constraints.push(orderBy(documentId()), limit(maxRows + 1));
    const snap = await getDocs(query(collection(db, path), ...constraints));
    const truncated = snap.docs.length > maxRows;
    const docs = truncated ? snap.docs.slice(0, maxRows) : snap.docs;
    return {
      items: docs
        .map(mapTpsDoc)
        .filter((t) => t.electionPeriodId === periodId)
        .sort((a, b) => a.kecamatanNama.localeCompare(b.kecamatanNama, 'id') || a.desaNama.localeCompare(b.desaNama, 'id') || a.nomorTps - b.nomorTps),
      truncated,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveTps(
  actor: ElectionUserDoc,
  input: Omit<TpsDoc, 'id' | 'createdByUid' | 'createdAt' | 'updatedAt' | 'totalPemilih' | 'ancestorCodes' | 'namaTps'> & {
    namaTps?: string;
    ancestorCodes?: string[];
  },
  existingId?: string,
): Promise<string> {
  const nomorTps = Math.trunc(Number(input.nomorTps));
  const desaCode = normalizeElectionCode(input.desaCode);
  const kode = normalizeElectionCode(input.kode || `${desaCode}-${String(nomorTps).padStart(3, '0')}`);
  const id = existingId || slugifyDocId(input.electionPeriodId, kode);
  const dpt = Math.max(0, Math.trunc(Number(input.dpt || 0)));
  const dptb = Math.max(0, Math.trunc(Number(input.dptb || 0)));
  const dpk = Math.max(0, Math.trunc(Number(input.dpk || 0)));
  const totalPemilih = dpt + dptb + dpk;
  const dapilCode = input.dapilCode ? normalizeElectionCode(input.dapilCode) : '';

  const payload = {
    electionPeriodId: input.electionPeriodId,
    kode,
    nomorTps,
    namaTps: cleanText(input.namaTps || formatTpsName(nomorTps, input.desaNama), ELECTION_LIMITS.MAX_NAME),
    negaraCode: normalizeElectionCode(input.negaraCode || 'ID'),
    provinsiCode: normalizeElectionCode(input.provinsiCode),
    provinsiNama: cleanText(input.provinsiNama, ELECTION_LIMITS.MAX_NAME),
    kabKotaCode: normalizeElectionCode(input.kabKotaCode),
    kabKotaNama: cleanText(input.kabKotaNama, ELECTION_LIMITS.MAX_NAME),
    kecamatanCode: normalizeElectionCode(input.kecamatanCode),
    kecamatanNama: cleanText(input.kecamatanNama, ELECTION_LIMITS.MAX_NAME),
    desaCode,
    desaNama: cleanText(input.desaNama, ELECTION_LIMITS.MAX_NAME),
    dapilId: cleanText(input.dapilId, ELECTION_LIMITS.MAX_ID),
    dapilCode,
    dapilNama: cleanText(input.dapilNama, ELECTION_LIMITS.MAX_NAME),
    dpt,
    dptb,
    dpk,
    totalPemilih,
    jumlahSaksiDibutuhkan: Math.max(1, Math.min(ELECTION_LIMITS.MAX_WITNESSES_PER_TPS, Math.trunc(Number(input.jumlahSaksiDibutuhkan || 1)))),
    alamat: cleanText(input.alamat, ELECTION_LIMITS.MAX_ADDRESS),
    status: input.status,
    ancestorCodes: buildAncestorCodes([
      ...(input.ancestorCodes ?? []),
      input.negaraCode || 'ID',
      input.provinsiCode,
      input.kabKotaCode,
      input.kecamatanCode,
      desaCode,
      dapilCode,
      kode,
    ]),
    createdByUid: actor.uid,
  };
  const errMsg = validateTpsPayload(payload);
  if (errMsg) throw new Error(errMsg);

  const path = `tps/${id}`;
  try {
    if (existingId) {
      const { electionPeriodId: _p, createdByUid: _c, ...mutable } = payload;
      await updateDoc(doc(db, 'tps', id), {
        ...mutable,
        updatedAt: serverTimestamp(),
      });
    } else {
      const check = await getDoc(doc(db, 'tps', id));
      if (check.exists()) throw new Error(`TPS dengan kode "${kode}" sudah ada pada periode ini.`);
      await setDoc(doc(db, 'tps', id), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await recordElectionAudit(
      makeActor(actor),
      'TPS',
      existingId ? 'UBAH' : 'BUAT',
      id,
      `${existingId ? 'Perbarui' : 'Tambah'} ${payload.namaTps} (${payload.kode}) · DPT ${dpt}, total pemilih ${totalPemilih}.`,
      payload.electionPeriodId,
    );
    return id;
  } catch (err) {
    handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteTps(actor: ElectionUserDoc, tps: TpsDoc): Promise<void> {
  const path = `tps/${tps.id}`;
  try {
    await deleteDoc(doc(db, 'tps', tps.id));
    await recordElectionAudit(makeActor(actor), 'TPS', 'HAPUS', tps.id, `Hapus ${tps.namaTps} (${tps.kode}).`, tps.electionPeriodId);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function batchUpsertTps(
  actor: ElectionUserDoc,
  periodId: string,
  items: Array<{ id: string; data: Omit<TpsDoc, 'id' | 'createdAt' | 'updatedAt'> }>,
  existingIds: Set<string>,
): Promise<{ created: number; updated: number }> {
  let created = 0;
  let updated = 0;
  const CHUNK = 400;
  try {
    for (let i = 0; i < items.length; i += CHUNK) {
      const batch = writeBatch(db);
      for (const item of items.slice(i, i + CHUNK)) {
        const ref = doc(db, 'tps', item.id);
        if (existingIds.has(item.id)) {
          const { electionPeriodId: _p, createdByUid: _c, ...mutable } = item.data;
          batch.update(ref, { ...mutable, updatedAt: serverTimestamp() });
          updated += 1;
        } else {
          batch.set(ref, { ...item.data, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
          created += 1;
        }
      }
      await batch.commit();
    }
    await recordElectionAudit(makeActor(actor), 'TPS', 'IMPORT', periodId, `Import TPS: ${created} baru, ${updated} diperbarui.`, periodId);
    return { created, updated };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'tps');
  }
}

// ---------------------------------------------------------------------------
// Parties & Candidates
// ---------------------------------------------------------------------------
function mapPartyDoc(snap: DocumentSnapshot): PartyDoc {
  const d = snap.data() as Record<string, unknown>;
  return {
    id: snap.id,
    electionPeriodId: String(d.electionPeriodId ?? ''),
    nomorUrut: Number(d.nomorUrut ?? 0),
    kode: String(d.kode ?? ''),
    nama: String(d.nama ?? ''),
    warnaHex: String(d.warnaHex ?? '#475569'),
    isPartaiUtama: Boolean(d.isPartaiUtama),
    status: d.status as ActiveStatus,
    createdByUid: String(d.createdByUid ?? ''),
    createdAt: tsToIso(d.createdAt),
    updatedAt: tsToIso(d.updatedAt),
  };
}

export async function listParties(periodId: string): Promise<PartyDoc[]> {
  const path = 'parties';
  try {
    const snap = await getDocs(query(collection(db, path), where('electionPeriodId', '==', periodId), orderBy(documentId()), limit(100)));
    return snap.docs.map(mapPartyDoc).sort((a, b) => a.nomorUrut - b.nomorUrut);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveParty(
  actor: ElectionUserDoc,
  input: Omit<PartyDoc, 'id' | 'createdByUid' | 'createdAt' | 'updatedAt'>,
  existingId?: string,
): Promise<string> {
  const kode = normalizeElectionCode(input.kode);
  const id = existingId || slugifyDocId(input.electionPeriodId, kode);
  const payload = {
    electionPeriodId: input.electionPeriodId,
    nomorUrut: Math.trunc(Number(input.nomorUrut)),
    kode,
    nama: cleanText(input.nama, ELECTION_LIMITS.MAX_NAME),
    warnaHex: cleanText(input.warnaHex, 7).toUpperCase(),
    isPartaiUtama: Boolean(input.isPartaiUtama),
    status: input.status,
    createdByUid: actor.uid,
  };
  const errMsg = validatePartyPayload(payload);
  if (errMsg) throw new Error(errMsg);

  const path = `parties/${id}`;
  try {
    if (existingId) {
      await updateDoc(doc(db, 'parties', id), {
        nomorUrut: payload.nomorUrut,
        kode: payload.kode,
        nama: payload.nama,
        warnaHex: payload.warnaHex,
        isPartaiUtama: payload.isPartaiUtama,
        status: payload.status,
        updatedAt: serverTimestamp(),
      });
    } else {
      const check = await getDoc(doc(db, 'parties', id));
      if (check.exists()) throw new Error(`Partai dengan kode "${kode}" sudah ada.`);
      await setDoc(doc(db, 'parties', id), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await recordElectionAudit(
      makeActor(actor),
      'PARTAI',
      existingId ? 'UBAH' : 'BUAT',
      id,
      `${existingId ? 'Perbarui' : 'Tambah'} partai #${payload.nomorUrut} ${payload.nama} (${payload.kode}).`,
      payload.electionPeriodId,
    );
    return id;
  } catch (err) {
    handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteParty(actor: ElectionUserDoc, party: PartyDoc): Promise<void> {
  const path = `parties/${party.id}`;
  try {
    await deleteDoc(doc(db, 'parties', party.id));
    await recordElectionAudit(makeActor(actor), 'PARTAI', 'HAPUS', party.id, `Hapus partai ${party.nama} (${party.kode}).`, party.electionPeriodId);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

function mapCandidateDoc(snap: DocumentSnapshot): CandidateDoc {
  const d = snap.data() as Record<string, unknown>;
  return {
    id: snap.id,
    electionPeriodId: String(d.electionPeriodId ?? ''),
    jenisPemilihan: d.jenisPemilihan as CandidateDoc['jenisPemilihan'],
    dapilId: String(d.dapilId ?? ''),
    dapilNama: String(d.dapilNama ?? ''),
    partyId: String(d.partyId ?? ''),
    partyKode: String(d.partyKode ?? ''),
    nomorUrut: Number(d.nomorUrut ?? 0),
    namaLengkap: String(d.namaLengkap ?? ''),
    jenisKelamin: (d.jenisKelamin === 'Laki-laki' || d.jenisKelamin === 'Perempuan') ? d.jenisKelamin : '',
    idAnggotaSimo: String(d.idAnggotaSimo ?? ''),
    status: d.status as ActiveStatus,
    createdByUid: String(d.createdByUid ?? ''),
    createdAt: tsToIso(d.createdAt),
    updatedAt: tsToIso(d.updatedAt),
  };
}

export async function listCandidates(periodId: string, maxRows = 500): Promise<CandidateDoc[]> {
  const path = 'candidates';
  try {
    const snap = await getDocs(query(collection(db, path), where('electionPeriodId', '==', periodId), orderBy(documentId()), limit(maxRows)));
    return snap.docs
      .map(mapCandidateDoc)
      .sort((a, b) => a.dapilNama.localeCompare(b.dapilNama, 'id') || a.partyKode.localeCompare(b.partyKode, 'id') || a.nomorUrut - b.nomorUrut);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveCandidate(
  actor: ElectionUserDoc,
  input: Omit<CandidateDoc, 'id' | 'createdByUid' | 'createdAt' | 'updatedAt'>,
  existingId?: string,
): Promise<string> {
  const nomorUrut = Math.trunc(Number(input.nomorUrut));
  const id = existingId || slugifyDocId(input.electionPeriodId, input.dapilId, input.partyKode || input.partyId, String(nomorUrut).padStart(2, '0'));
  const payload = {
    electionPeriodId: input.electionPeriodId,
    jenisPemilihan: input.jenisPemilihan,
    dapilId: cleanText(input.dapilId, ELECTION_LIMITS.MAX_ID),
    dapilNama: cleanText(input.dapilNama, ELECTION_LIMITS.MAX_NAME),
    partyId: cleanText(input.partyId, ELECTION_LIMITS.MAX_ID),
    partyKode: cleanText(input.partyKode, ELECTION_LIMITS.MAX_CODE),
    nomorUrut,
    namaLengkap: cleanText(input.namaLengkap, ELECTION_LIMITS.MAX_NAME),
    jenisKelamin: input.jenisKelamin,
    idAnggotaSimo: cleanText(input.idAnggotaSimo, ELECTION_LIMITS.MAX_SIMO_MEMBER_ID),
    status: input.status,
    createdByUid: actor.uid,
  };
  const errMsg = validateCandidatePayload(payload);
  if (errMsg) throw new Error(errMsg);

  const path = `candidates/${id}`;
  try {
    if (existingId) {
      await updateDoc(doc(db, 'candidates', id), {
        jenisPemilihan: payload.jenisPemilihan,
        dapilId: payload.dapilId,
        dapilNama: payload.dapilNama,
        partyId: payload.partyId,
        partyKode: payload.partyKode,
        nomorUrut: payload.nomorUrut,
        namaLengkap: payload.namaLengkap,
        jenisKelamin: payload.jenisKelamin,
        idAnggotaSimo: payload.idAnggotaSimo,
        status: payload.status,
        updatedAt: serverTimestamp(),
      });
    } else {
      const check = await getDoc(doc(db, 'candidates', id));
      if (check.exists()) throw new Error(`Caleg nomor urut ${nomorUrut} pada dapil & partai ini sudah ada.`);
      await setDoc(doc(db, 'candidates', id), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await recordElectionAudit(
      makeActor(actor),
      'CALEG',
      existingId ? 'UBAH' : 'BUAT',
      id,
      `${existingId ? 'Perbarui' : 'Tambah'} caleg #${nomorUrut} ${payload.namaLengkap} (${payload.partyKode} · ${payload.dapilNama}).`,
      payload.electionPeriodId,
    );
    return id;
  } catch (err) {
    handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteCandidate(actor: ElectionUserDoc, candidate: CandidateDoc): Promise<void> {
  const path = `candidates/${candidate.id}`;
  try {
    await deleteDoc(doc(db, 'candidates', candidate.id));
    await recordElectionAudit(
      makeActor(actor),
      'CALEG',
      'HAPUS',
      candidate.id,
      `Hapus caleg #${candidate.nomorUrut} ${candidate.namaLengkap} (${candidate.partyKode}).`,
      candidate.electionPeriodId,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function batchUpsertCandidates(
  actor: ElectionUserDoc,
  periodId: string,
  items: Array<{ id: string; data: Omit<CandidateDoc, 'id' | 'createdAt' | 'updatedAt'> }>,
  existingIds: Set<string>,
): Promise<{ created: number; updated: number }> {
  let created = 0;
  let updated = 0;
  const CHUNK = 400;
  try {
    for (let i = 0; i < items.length; i += CHUNK) {
      const batch = writeBatch(db);
      for (const item of items.slice(i, i + CHUNK)) {
        const ref = doc(db, 'candidates', item.id);
        if (existingIds.has(item.id)) {
          const { electionPeriodId: _p, createdByUid: _c, ...mutable } = item.data;
          batch.update(ref, { ...mutable, updatedAt: serverTimestamp() });
          updated += 1;
        } else {
          batch.set(ref, { ...item.data, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
          created += 1;
        }
      }
      await batch.commit();
    }
    await recordElectionAudit(makeActor(actor), 'CALEG', 'IMPORT', periodId, `Import caleg: ${created} baru, ${updated} diperbarui.`, periodId);
    return { created, updated };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'candidates');
  }
}

// ---------------------------------------------------------------------------
// Audit Logs & Backup Snapshot
// ---------------------------------------------------------------------------
export async function listElectionAuditLogs(
  pageSize = 30,
  cursor: DocumentSnapshot | null = null,
): Promise<CursorPage<ElectionAuditLogDoc>> {
  const path = 'election_audit_logs';
  try {
    const constraints: QueryConstraint[] = [orderBy('createdAt', 'desc'), orderBy(documentId(), 'desc'), limit(pageSize + 1)];
    if (cursor) constraints.push(startAfter(cursor));
    const snap = await getDocs(query(collection(db, path), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      items: docs.map((s) => {
        const d = s.data() as Record<string, unknown>;
        return {
          id: s.id,
          actorUid: String(d.actorUid ?? ''),
          actorEmail: String(d.actorEmail ?? ''),
          actorRole: String(d.actorRole ?? ''),
          modul: d.modul as AuditModule,
          aksi: String(d.aksi ?? ''),
          targetId: String(d.targetId ?? ''),
          ringkasan: String(d.ringkasan ?? ''),
          electionPeriodId: String(d.electionPeriodId ?? ''),
          createdAt: tsToIso(d.createdAt),
        };
      }),
      lastDoc: docs[docs.length - 1] ?? null,
      hasMore,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function buildElectionMasterBackup(
  actor: ElectionUserDoc,
  periodId: string,
): Promise<Record<string, unknown>> {
  const [periods, regions, dapils, tpsRes, parties, candidates, migrations] = await Promise.all([
    listPeriods(),
    periodId ? listRegions(actor, periodId, 2000) : Promise.resolve([]),
    periodId ? listDapils(actor, periodId) : Promise.resolve([]),
    periodId ? listTpsBounded(actor, periodId, 3000) : Promise.resolve({ items: [], truncated: false }),
    periodId ? listParties(periodId) : Promise.resolve([]),
    periodId ? listCandidates(periodId, 2000) : Promise.resolve([]),
    listMigrations(),
  ]);

  await recordElectionAudit(
    makeActor(actor),
    'BACKUP',
    'BACKUP',
    periodId || 'SEMUA_PERIODE',
    `Unduh snapshot JSON Master Pemilu (${regions.length} wilayah, ${dapils.length} dapil, ${tpsRes.items.length} TPS, ${parties.length} partai, ${candidates.length} caleg).`,
    periodId,
  );

  return {
    label: 'DATA INTERNAL — BACKUP MASTER PEMILU',
    schemaVersion: CURRENT_ELECTION_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    exportedBy: actor.email,
    periodId: periodId || null,
    tpsTruncated: tpsRes.truncated,
    counts: {
      periods: periods.length,
      regions: regions.length,
      dapils: dapils.length,
      tps: tpsRes.items.length,
      parties: parties.length,
      candidates: candidates.length,
      migrations: migrations.length,
    },
    periods,
    regions,
    dapils,
    tps: tpsRes.items,
    parties,
    candidates,
    migrations,
  };
}
