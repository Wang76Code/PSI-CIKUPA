// Complete Firestore data client for:
// "SISTEM INFORMASI KOORDINASI DAN KONSOLIDASI PSI DPC CIKUPA".
// Uses bounded queries (quota-safe), atomic batch writes for audit trails,
// safe HTTPS URL validation, and controlled deduplicated Google Sheets sync.

import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { QueryConstraint } from 'firebase/firestore';
import {
  COORD_BOOTSTRAP_ADMIN_EMAIL,
  COORD_COLLECTIONS,
  COORD_LIMITS,
  buildCikupaOrgStructureSeed,
  buildDefaultMeetingTypesSeed,
  buildDefaultPositionsSeed,
  cleanCoordText,
  generateAgendaNumber,
  generateDecisionNumber,
  generateQrToken,
  hashEmailForInviteId,
  isDpcWideRole,
  isValidDocId,
  isValidSafeHttpsUrl,
  slugifyCoordId,
} from '../shared/coordinationSchema';
import type {
  AssignmentHistoryEntry,
  AttendanceStatus,
  CoordActiveStatus,
  CoordAuditLogDoc,
  CoordAuditModule,
  CoordInviteDoc,
  CoordNotificationDoc,
  CoordNotificationType,
  CoordRole,
  CoordScopeLevel,
  CoordUserDoc,
  FollowUpTaskDoc,
  InvitationRsvpStatus,
  MeetingAgendaDoc,
  MeetingAttendanceDoc,
  MeetingDecisionDoc,
  MeetingDoc,
  MeetingDocumentDoc,
  MeetingInvitationDoc,
  MeetingLevel,
  MeetingMinutesDoc,
  MeetingPhotoDoc,
  MeetingStatus,
  MeetingTypeDoc,
  MinutesStatus,
  OrgMemberDoc,
  OrgPositionDoc,
  OrgType,
  OrganizationDoc,
  TaskPriority,
  TaskStatus,
} from '../shared/coordinationSchema';
import { db } from './firebase';
import { OperationType, handleFirestoreError } from './firestoreClient';
import { apiRequest } from './api';
import type { RapatRecord } from '../shared/schema';

export interface CoordAccessState {
  profile: CoordUserDoc | null;
  pendingInvite: CoordInviteDoc | null;
  isBootstrapCandidate: boolean;
  isElectionAdminCandidate: boolean;
}

export function isCoordBootstrapEmail(email: string | null | undefined): boolean {
  return String(email ?? '').trim().toLowerCase() === COORD_BOOTSTRAP_ADMIN_EMAIL;
}

function nowIsoLocal(): string {
  return new Date().toISOString();
}

function nowTimeHm(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function buildAuditPayload(params: {
  actor: CoordUserDoc;
  module: CoordAuditModule;
  action: CoordAuditLogDoc['action'];
  targetId: string;
  targetLabel: string;
  villageCode?: string;
  summary: string;
}): { id: string; data: Record<string, unknown> } {
  const id = slugifyCoordId('AUD', params.module);
  return {
    id,
    data: {
      id,
      module: params.module,
      action: params.action,
      targetId: cleanCoordText(params.targetId, 128),
      targetLabel: cleanCoordText(params.targetLabel, 220),
      villageCode: cleanCoordText(params.villageCode ?? '', 64),
      summary: cleanCoordText(params.summary, 600),
      actorUid: params.actor.uid,
      actorEmail: params.actor.email,
      actorName: cleanCoordText(params.actor.namaLengkap, 160),
      actorRole: cleanCoordText(params.actor.role, 120),
      createdAt: serverTimestamp(),
    },
  };
}

export async function logCoordAudit(params: {
  actor: CoordUserDoc;
  module: CoordAuditModule;
  action: CoordAuditLogDoc['action'];
  targetId: string;
  targetLabel: string;
  villageCode?: string;
  summary: string;
}): Promise<void> {
  const { id, data } = buildAuditPayload(params);
  try {
    await setDoc(doc(db, COORD_COLLECTIONS.AUDIT_LOGS, id), data);
  } catch (err) {
    console.warn('Audit log write skipped:', err);
  }
}

export async function createCoordNotification(params: {
  actor: CoordUserDoc;
  type: CoordNotificationType;
  title: string;
  message: string;
  recipientUid?: string;
  villageCode?: string;
  meetingId?: string;
  taskId?: string;
}): Promise<void> {
  const id = slugifyCoordId('NTF', 'MSG');
  const payload = {
    id,
    type: params.type,
    title: cleanCoordText(params.title, 160),
    message: cleanCoordText(params.message, 1000),
    recipientUid: cleanCoordText(params.recipientUid ?? '', 128),
    villageCode: cleanCoordText(params.villageCode ?? '', 64),
    meetingId: cleanCoordText(params.meetingId ?? '', 128),
    taskId: cleanCoordText(params.taskId ?? '', 128),
    isReadByUids: [],
    createdByEmail: params.actor.email,
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, COORD_COLLECTIONS.NOTIFICATIONS, id), payload);
  } catch (err) {
    console.warn('Notification write skipped:', err);
  }
}

// =========================================================================
// ACCESS / AUTH PROFILE / INVITES
// =========================================================================
export async function loadMyCoordAccess(user: User): Promise<CoordAccessState> {
  if (!user.emailVerified || !user.email) {
    return {
      profile: null,
      pendingInvite: null,
      isBootstrapCandidate: false,
      isElectionAdminCandidate: false,
    };
  }
  const uid = user.uid;
  const email = user.email.trim().toLowerCase();
  const isBootstrapCandidate = isCoordBootstrapEmail(email);

  let profile: CoordUserDoc | null = null;
  try {
    const snap = await getDoc(doc(db, COORD_COLLECTIONS.USERS, uid));
    if (snap.exists()) {
      profile = snap.data() as CoordUserDoc;
    }
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code ?? '') : '';
    if (code !== 'permission-denied') {
      handleFirestoreError(err, OperationType.GET, `${COORD_COLLECTIONS.USERS}/${uid}`);
    }
  }

  let pendingInvite: CoordInviteDoc | null = null;
  if (!profile && email) {
    try {
      const inviteId = await hashEmailForInviteId(email);
      const invSnap = await getDoc(doc(db, COORD_COLLECTIONS.INVITES, inviteId));
      if (invSnap.exists()) {
        const inv = invSnap.data() as CoordInviteDoc;
        if (inv.status === 'Menunggu' && inv.email.toLowerCase() === email) {
          pendingInvite = inv;
        }
      }
    } catch {
      // No invite found or unreadable
    }
  }

  let isElectionAdminCandidate = false;
  if (!profile && !isBootstrapCandidate) {
    try {
      const elSnap = await getDoc(doc(db, 'election_users', uid));
      if (elSnap.exists()) {
        const el = elSnap.data() as { status?: string; role?: string };
        isElectionAdminCandidate =
          el.status === 'Aktif' &&
          (el.role === 'SUPER ADMINISTRATOR' || el.role === 'ADMINISTRATOR PARTAI');
      }
    } catch {
      isElectionAdminCandidate = false;
    }
  }

  return { profile, pendingInvite, isBootstrapCandidate, isElectionAdminCandidate };
}

export async function activateCoordSuperAdmin(user: User): Promise<CoordUserDoc> {
  const email = (user.email ?? '').trim().toLowerCase();
  const nama = cleanCoordText(user.displayName || email.split('@')[0] || 'Administrator', COORD_LIMITS.maxName);
  const payload = {
    uid: user.uid,
    email,
    namaLengkap: nama,
    role: 'Super Administrator' as CoordRole,
    scopeLevel: 'DPC' as CoordScopeLevel,
    organizationId: 'ORG_DPC_CIKUPA',
    villageCode: '',
    villageName: 'SEMUA',
    jabatan: 'Super Administrator DPC',
    noTelepon: '',
    status: 'Aktif' as CoordActiveStatus,
    invitedByUid: '',
    lastLoginAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, COORD_COLLECTIONS.USERS, user.uid), payload);
    const audit = buildAuditPayload({
      actor: payload as unknown as CoordUserDoc,
      module: 'AKSES',
      action: 'CREATE',
      targetId: user.uid,
      targetLabel: email,
      summary: `Aktivasi awal Super Administrator modul Koordinasi & Rapat (${email}).`,
    });
    batch.set(doc(db, COORD_COLLECTIONS.AUDIT_LOGS, audit.id), audit.data);
    await batch.commit();
    return payload as unknown as CoordUserDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${COORD_COLLECTIONS.USERS}/${user.uid}`);
  }
}

export async function claimCoordInvite(user: User, invite: CoordInviteDoc): Promise<CoordUserDoc> {
  const email = (user.email ?? '').trim().toLowerCase();
  const nama = cleanCoordText(invite.namaLengkap || user.displayName || email, COORD_LIMITS.maxName);
  const userPayload = {
    uid: user.uid,
    email,
    namaLengkap: nama,
    role: invite.role,
    scopeLevel: invite.scopeLevel,
    organizationId: invite.organizationId || '',
    villageCode: invite.villageCode || '',
    villageName: invite.villageName || (isDpcWideRole(invite.role) ? 'SEMUA' : ''),
    jabatan: invite.jabatan || invite.role,
    noTelepon: invite.noTelepon || '',
    status: 'Aktif' as CoordActiveStatus,
    invitedByUid: invite.invitedByUid,
    inviteId: invite.id,
    lastLoginAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, COORD_COLLECTIONS.USERS, user.uid), userPayload);
    batch.update(doc(db, COORD_COLLECTIONS.INVITES, invite.id), {
      status: 'Diterima',
      claimedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
    const audit = buildAuditPayload({
      actor: userPayload as unknown as CoordUserDoc,
      module: 'AKSES',
      action: 'CREATE',
      targetId: user.uid,
      targetLabel: email,
      villageCode: invite.villageCode,
      summary: `Klaim undangan akses sebagai ${invite.role} (${email}).`,
    });
    batch.set(doc(db, COORD_COLLECTIONS.AUDIT_LOGS, audit.id), audit.data);
    await batch.commit();
    return userPayload as unknown as CoordUserDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `${COORD_COLLECTIONS.INVITES}/${invite.id}`);
  }
}

export async function recordCoordLogin(actor: CoordUserDoc): Promise<void> {
  try {
    await updateDoc(doc(db, COORD_COLLECTIONS.USERS, actor.uid), {
      lastLoginAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logCoordAudit({
      actor,
      module: 'LOGIN',
      action: 'LOGIN',
      targetId: actor.uid,
      targetLabel: actor.email,
      villageCode: actor.villageCode,
      summary: `Masuk ke modul Koordinasi & Rapat sebagai ${actor.role}.`,
    });
  } catch {
    // Non-blocking login audit
  }
}

export async function listCoordUsers(actor: CoordUserDoc): Promise<CoordUserDoc[]> {
  try {
    const constraints: QueryConstraint[] = [];
    if (!isDpcWideRole(actor.role) && actor.villageCode) {
      constraints.push(where('villageCode', '==', actor.villageCode));
    }
    constraints.push(limit(250));
    const snap = await getDocs(query(collection(db, COORD_COLLECTIONS.USERS), ...constraints));
    return snap.docs.map((d) => d.data() as CoordUserDoc).sort((a, b) => a.namaLengkap.localeCompare(b.namaLengkap));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, COORD_COLLECTIONS.USERS);
  }
}

export async function updateCoordUserRole(
  actor: CoordUserDoc,
  target: CoordUserDoc,
  patch: {
    namaLengkap: string;
    role: CoordRole;
    scopeLevel: CoordScopeLevel;
    organizationId: string;
    villageCode: string;
    villageName: string;
    jabatan: string;
    noTelepon: string;
    status: CoordActiveStatus;
  },
): Promise<void> {
  try {
    await updateDoc(doc(db, COORD_COLLECTIONS.USERS, target.uid), {
      namaLengkap: cleanCoordText(patch.namaLengkap, COORD_LIMITS.maxName),
      role: patch.role,
      scopeLevel: patch.scopeLevel,
      organizationId: cleanCoordText(patch.organizationId, 128),
      villageCode: cleanCoordText(patch.villageCode, 64),
      villageName: cleanCoordText(patch.villageName, 160),
      jabatan: cleanCoordText(patch.jabatan, 160),
      noTelepon: cleanCoordText(patch.noTelepon, 32),
      status: patch.status,
      updatedAt: serverTimestamp(),
    });
    await logCoordAudit({
      actor,
      module: 'AKSES',
      action: 'UPDATE',
      targetId: target.uid,
      targetLabel: target.email,
      villageCode: patch.villageCode,
      summary: `Memperbarui akses ${target.email} menjadi ${patch.role} (${patch.status}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${COORD_COLLECTIONS.USERS}/${target.uid}`);
  }
}

export async function listCoordInvites(): Promise<CoordInviteDoc[]> {
  try {
    const snap = await getDocs(query(collection(db, COORD_COLLECTIONS.INVITES), limit(250)));
    return snap.docs.map((d) => d.data() as CoordInviteDoc);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, COORD_COLLECTIONS.INVITES);
  }
}

export async function createCoordInvite(
  actor: CoordUserDoc,
  input: {
    email: string;
    namaLengkap: string;
    role: CoordRole;
    scopeLevel: CoordScopeLevel;
    organizationId: string;
    villageCode: string;
    villageName: string;
    jabatan: string;
    noTelepon: string;
  },
): Promise<CoordInviteDoc> {
  const email = input.email.replace(/[\u200B-\u200D\uFEFF]/g, '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Format email Google tidak valid.');
  }
  const id = await hashEmailForInviteId(email);
  const mutableFields = {
    namaLengkap: cleanCoordText(input.namaLengkap, COORD_LIMITS.maxName),
    role: input.role,
    scopeLevel: input.scopeLevel,
    organizationId: cleanCoordText(input.organizationId, 128),
    villageCode: cleanCoordText(input.villageCode, 64),
    villageName: cleanCoordText(input.villageName, 160),
    jabatan: cleanCoordText(input.jabatan, 160),
    noTelepon: cleanCoordText(input.noTelepon, 32),
    status: 'Menunggu' as const,
    invitedByUid: actor.uid,
    invitedByEmail: actor.email,
    claimedByUid: '',
  };
  const payload = {
    id,
    email,
    ...mutableFields,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    const inviteRef = doc(db, COORD_COLLECTIONS.INVITES, id);
    const existingSnap = await getDoc(inviteRef);
    if (existingSnap.exists()) {
      const existing = existingSnap.data() as CoordInviteDoc;
      if (existing.status === 'Diterima') {
        throw new Error(
          `Email ${email} sudah pernah mengaktifkan akun. Ubah peran atau statusnya langsung pada tab "Pengguna Aktif".`,
        );
      }
      await updateDoc(inviteRef, {
        ...mutableFields,
        updatedAt: serverTimestamp(),
      });
      await logCoordAudit({
        actor,
        module: 'AKSES',
        action: 'UPDATE',
        targetId: id,
        targetLabel: email,
        villageCode: mutableFields.villageCode,
        summary: `Memperbarui/mengundang ulang ${email} sebagai ${input.role}.`,
      });
      return { ...existing, ...mutableFields } as unknown as CoordInviteDoc;
    }

    await setDoc(inviteRef, payload);
    await logCoordAudit({
      actor,
      module: 'AKSES',
      action: 'CREATE',
      targetId: id,
      targetLabel: email,
      villageCode: payload.villageCode,
      summary: `Mengundang ${email} sebagai ${input.role}.`,
    });
    return payload as unknown as CoordInviteDoc;
  } catch (err) {
    if (err instanceof Error && err.message.includes('sudah pernah mengaktifkan akun')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `${COORD_COLLECTIONS.INVITES}/${id}`);
  }
}

export async function updateCoordInvite(
  actor: CoordUserDoc,
  invite: CoordInviteDoc,
  input: {
    namaLengkap: string;
    role: CoordRole;
    scopeLevel: CoordScopeLevel;
    organizationId: string;
    villageCode: string;
    villageName: string;
    jabatan: string;
    noTelepon: string;
    status: 'Menunggu' | 'Dicabut';
  },
): Promise<void> {
  try {
    await updateDoc(doc(db, COORD_COLLECTIONS.INVITES, invite.id), {
      namaLengkap: cleanCoordText(input.namaLengkap, COORD_LIMITS.maxName),
      role: input.role,
      scopeLevel: input.scopeLevel,
      organizationId: cleanCoordText(input.organizationId, 128),
      villageCode: cleanCoordText(input.villageCode, 64),
      villageName: cleanCoordText(input.villageName, 160),
      jabatan: cleanCoordText(input.jabatan, 160),
      noTelepon: cleanCoordText(input.noTelepon, 32),
      status: input.status,
      updatedAt: serverTimestamp(),
    });
    await logCoordAudit({
      actor,
      module: 'AKSES',
      action: 'UPDATE',
      targetId: invite.id,
      targetLabel: invite.email,
      villageCode: input.villageCode,
      summary: `Memperbarui undangan ${invite.email} (${input.role}, ${input.status}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${COORD_COLLECTIONS.INVITES}/${invite.id}`);
  }
}

export async function revokeCoordInvite(actor: CoordUserDoc, invite: CoordInviteDoc): Promise<void> {
  try {
    await updateDoc(doc(db, COORD_COLLECTIONS.INVITES, invite.id), {
      status: 'Dicabut',
      updatedAt: serverTimestamp(),
    });
    await logCoordAudit({
      actor,
      module: 'AKSES',
      action: 'UPDATE',
      targetId: invite.id,
      targetLabel: invite.email,
      villageCode: invite.villageCode,
      summary: `Mencabut undangan akses ${invite.email}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${COORD_COLLECTIONS.INVITES}/${invite.id}`);
  }
}

// =========================================================================
// STRUCTURAL DEFAULTS SEED (explicit admin action, zero fake records)
// =========================================================================
export async function seedDefaultCoordinationStructure(actor: CoordUserDoc): Promise<{
  orgsCreated: number;
  positionsCreated: number;
  typesCreated: number;
}> {
  const orgs = buildCikupaOrgStructureSeed();
  const positions = buildDefaultPositionsSeed();
  const types = buildDefaultMeetingTypesSeed();

  let orgsCreated = 0;
  let positionsCreated = 0;
  let typesCreated = 0;

  try {
    const existingOrgs = await getDocs(query(collection(db, COORD_COLLECTIONS.ORGANIZATIONS), limit(100)));
    const existingOrgIds = new Set(existingOrgs.docs.map((d) => d.id));

    const existingPos = await getDocs(query(collection(db, COORD_COLLECTIONS.POSITIONS), limit(100)));
    const existingPosIds = new Set(existingPos.docs.map((d) => d.id));

    const existingTypes = await getDocs(query(collection(db, COORD_COLLECTIONS.MEETING_TYPES), limit(100)));
    const existingTypeIds = new Set(existingTypes.docs.map((d) => d.id));

    const batch = writeBatch(db);
    for (const o of orgs) {
      if (!existingOrgIds.has(o.id)) {
        batch.set(doc(db, COORD_COLLECTIONS.ORGANIZATIONS, o.id), {
          ...o,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        orgsCreated++;
      }
    }
    for (const p of positions) {
      if (!existingPosIds.has(p.id)) {
        batch.set(doc(db, COORD_COLLECTIONS.POSITIONS, p.id), {
          ...p,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        positionsCreated++;
      }
    }
    for (const t of types) {
      if (!existingTypeIds.has(t.id)) {
        batch.set(doc(db, COORD_COLLECTIONS.MEETING_TYPES, t.id), {
          ...t,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        typesCreated++;
      }
    }

    if (orgsCreated + positionsCreated + typesCreated > 0) {
      await batch.commit();
      await logCoordAudit({
        actor,
        module: 'STRUKTUR',
        action: 'CREATE',
        targetId: 'SEED_DEFAULT',
        targetLabel: 'Struktur & Kategori Default Cikupa',
        summary: `Inisialisasi struktur resmi: ${orgsCreated} unit organisasi, ${positionsCreated} jabatan, ${typesCreated} jenis rapat.`,
      });
    }
    return { orgsCreated, positionsCreated, typesCreated };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, COORD_COLLECTIONS.ORGANIZATIONS);
  }
}

// =========================================================================
// ORGANIZATIONS, POSITIONS, MEMBERS
// =========================================================================
export async function listOrganizations(): Promise<OrganizationDoc[]> {
  try {
    const snap = await getDocs(query(collection(db, COORD_COLLECTIONS.ORGANIZATIONS), limit(200)));
    return snap.docs.map((d) => d.data() as OrganizationDoc).sort((a, b) => a.sortOrder - b.sortOrder || a.nama.localeCompare(b.nama));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, COORD_COLLECTIONS.ORGANIZATIONS);
  }
}

export async function saveOrganization(
  actor: CoordUserDoc,
  input: {
    id?: string;
    kode: string;
    nama: string;
    tipe: OrgType;
    parentId: string;
    villageCode: string;
    villageName: string;
    alamatSekretariat: string;
    noKontak: string;
    keterangan: string;
    status: CoordActiveStatus;
    sortOrder: number;
  },
): Promise<OrganizationDoc> {
  const isEdit = Boolean(input.id && isValidDocId(input.id));
  const id = isEdit ? (input.id as string) : slugifyCoordId('ORG', input.kode || input.nama);
  const base = {
    kode: cleanCoordText(input.kode, 64).toUpperCase().replace(/[^A-Z0-9._-]/g, '-'),
    nama: cleanCoordText(input.nama, COORD_LIMITS.maxName),
    tipe: input.tipe,
    parentId: cleanCoordText(input.parentId, 128),
    villageCode: cleanCoordText(input.villageCode, 64),
    villageName: cleanCoordText(input.villageName, 160),
    alamatSekretariat: cleanCoordText(input.alamatSekretariat, 300),
    noKontak: cleanCoordText(input.noKontak, 32),
    keterangan: cleanCoordText(input.keterangan, 1000),
    status: input.status,
    sortOrder: Math.max(0, Math.min(10000, Math.round(input.sortOrder || 50))),
  };
  try {
    if (isEdit) {
      await updateDoc(doc(db, COORD_COLLECTIONS.ORGANIZATIONS, id), { ...base, updatedAt: serverTimestamp() });
      await logCoordAudit({ actor, module: 'STRUKTUR', action: 'UPDATE', targetId: id, targetLabel: base.nama, villageCode: base.villageCode, summary: `Mengubah unit organisasi ${base.nama}.` });
    } else {
      await setDoc(doc(db, COORD_COLLECTIONS.ORGANIZATIONS, id), { id, ...base, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
      await logCoordAudit({ actor, module: 'STRUKTUR', action: 'CREATE', targetId: id, targetLabel: base.nama, villageCode: base.villageCode, summary: `Menambah unit organisasi ${base.nama}.` });
    }
    return { id, ...base } as OrganizationDoc;
  } catch (err) {
    handleFirestoreError(err, isEdit ? OperationType.UPDATE : OperationType.CREATE, `${COORD_COLLECTIONS.ORGANIZATIONS}/${id}`);
  }
}

export async function deleteOrganization(actor: CoordUserDoc, org: OrganizationDoc): Promise<void> {
  try {
    await deleteDoc(doc(db, COORD_COLLECTIONS.ORGANIZATIONS, org.id));
    await logCoordAudit({ actor, module: 'STRUKTUR', action: 'DELETE', targetId: org.id, targetLabel: org.nama, villageCode: org.villageCode, summary: `Menghapus unit organisasi ${org.nama}.` });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${COORD_COLLECTIONS.ORGANIZATIONS}/${org.id}`);
  }
}

export async function listPositions(): Promise<OrgPositionDoc[]> {
  try {
    const snap = await getDocs(query(collection(db, COORD_COLLECTIONS.POSITIONS), limit(200)));
    return snap.docs.map((d) => d.data() as OrgPositionDoc).sort((a, b) => a.levelUrutan - b.levelUrutan || a.namaJabatan.localeCompare(b.namaJabatan));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, COORD_COLLECTIONS.POSITIONS);
  }
}

export async function savePosition(
  actor: CoordUserDoc,
  input: Omit<OrgPositionDoc, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
): Promise<OrgPositionDoc> {
  const isEdit = Boolean(input.id && isValidDocId(input.id));
  const id = isEdit ? (input.id as string) : slugifyCoordId('POS', input.kode || input.namaJabatan);
  const base = {
    kode: cleanCoordText(input.kode, 64).toUpperCase().replace(/[^A-Z0-9._-]/g, '-'),
    namaJabatan: cleanCoordText(input.namaJabatan, 160),
    tipeOrganisasi: input.tipeOrganisasi,
    levelUrutan: Math.max(1, Math.min(500, Math.round(input.levelUrutan || 1))),
    atasanJabatan: cleanCoordText(input.atasanJabatan, 160),
    deskripsiTugas: cleanCoordText(input.deskripsiTugas, 1000),
    status: input.status,
  };
  try {
    if (isEdit) {
      await updateDoc(doc(db, COORD_COLLECTIONS.POSITIONS, id), { ...base, updatedAt: serverTimestamp() });
      await logCoordAudit({ actor, module: 'JABATAN', action: 'UPDATE', targetId: id, targetLabel: base.namaJabatan, summary: `Mengubah jabatan ${base.namaJabatan}.` });
    } else {
      await setDoc(doc(db, COORD_COLLECTIONS.POSITIONS, id), { id, ...base, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
      await logCoordAudit({ actor, module: 'JABATAN', action: 'CREATE', targetId: id, targetLabel: base.namaJabatan, summary: `Menambah jabatan ${base.namaJabatan}.` });
    }
    return { id, ...base } as OrgPositionDoc;
  } catch (err) {
    handleFirestoreError(err, isEdit ? OperationType.UPDATE : OperationType.CREATE, `${COORD_COLLECTIONS.POSITIONS}/${id}`);
  }
}

export async function listOrgMembers(actor: CoordUserDoc): Promise<OrgMemberDoc[]> {
  try {
    const constraints: QueryConstraint[] = [];
    if (!isDpcWideRole(actor.role) && actor.villageCode) {
      constraints.push(where('villageCode', '==', actor.villageCode));
    }
    constraints.push(limit(500));
    const snap = await getDocs(query(collection(db, COORD_COLLECTIONS.MEMBERS), ...constraints));
    return snap.docs.map((d) => d.data() as OrgMemberDoc).sort((a, b) => a.namaLengkap.localeCompare(b.namaLengkap));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, COORD_COLLECTIONS.MEMBERS);
  }
}

export async function saveOrgMember(
  actor: CoordUserDoc,
  input: Omit<OrgMemberDoc, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
): Promise<OrgMemberDoc> {
  const isEdit = Boolean(input.id && isValidDocId(input.id));
  const id = isEdit ? (input.id as string) : slugifyCoordId('MBR', input.namaLengkap);
  const safeHistory: AssignmentHistoryEntry[] = (input.riwayatPenugasan || []).slice(0, 30).map((h) => ({
    jabatan: cleanCoordText(h.jabatan, 160),
    organisasi: cleanCoordText(h.organisasi, 160),
    mulai: cleanCoordText(h.mulai, 10),
    selesai: cleanCoordText(h.selesai, 10),
    keterangan: cleanCoordText(h.keterangan, 300),
  }));
  const base = {
    idAnggotaSimo: cleanCoordText(input.idAnggotaSimo, 64),
    namaLengkap: cleanCoordText(input.namaLengkap, 160),
    jabatanId: cleanCoordText(input.jabatanId, 128),
    jabatanNama: cleanCoordText(input.jabatanNama, 160),
    organizationId: cleanCoordText(input.organizationId, 128),
    organizationNama: cleanCoordText(input.organizationNama, 160),
    tipeOrganisasi: input.tipeOrganisasi,
    villageCode: cleanCoordText(input.villageCode, 64),
    villageName: cleanCoordText(input.villageName, 160),
    noKontak: cleanCoordText(input.noKontak, 32),
    email: cleanCoordText(input.email, 200),
    atasanNama: cleanCoordText(input.atasanNama, 160),
    statusKepengurusan: input.statusKepengurusan,
    tanggalMulai: cleanCoordText(input.tanggalMulai, 10),
    riwayatPenugasan: safeHistory,
    catatan: cleanCoordText(input.catatan, 1000),
  };
  try {
    if (isEdit) {
      await updateDoc(doc(db, COORD_COLLECTIONS.MEMBERS, id), { ...base, updatedAt: serverTimestamp() });
      await logCoordAudit({ actor, module: 'ANGGOTA_STRUKTUR', action: 'UPDATE', targetId: id, targetLabel: base.namaLengkap, villageCode: base.villageCode, summary: `Mengubah data pengurus ${base.namaLengkap} (${base.jabatanNama}).` });
    } else {
      await setDoc(doc(db, COORD_COLLECTIONS.MEMBERS, id), { id, ...base, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
      await logCoordAudit({ actor, module: 'ANGGOTA_STRUKTUR', action: 'CREATE', targetId: id, targetLabel: base.namaLengkap, villageCode: base.villageCode, summary: `Menambah pengurus ${base.namaLengkap} (${base.jabatanNama}).` });
    }
    return { id, ...base } as OrgMemberDoc;
  } catch (err) {
    handleFirestoreError(err, isEdit ? OperationType.UPDATE : OperationType.CREATE, `${COORD_COLLECTIONS.MEMBERS}/${id}`);
  }
}

export async function deleteOrgMember(actor: CoordUserDoc, member: OrgMemberDoc): Promise<void> {
  try {
    await deleteDoc(doc(db, COORD_COLLECTIONS.MEMBERS, member.id));
    await logCoordAudit({ actor, module: 'ANGGOTA_STRUKTUR', action: 'DELETE', targetId: member.id, targetLabel: member.namaLengkap, villageCode: member.villageCode, summary: `Menghapus pengurus ${member.namaLengkap}.` });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${COORD_COLLECTIONS.MEMBERS}/${member.id}`);
  }
}

// =========================================================================
// MEETING TYPES & MEETINGS (CRUD + SOFT DELETE + RESTORE)
// =========================================================================
export async function listMeetingTypes(): Promise<MeetingTypeDoc[]> {
  try {
    const snap = await getDocs(query(collection(db, COORD_COLLECTIONS.MEETING_TYPES), limit(100)));
    return snap.docs.map((d) => d.data() as MeetingTypeDoc).sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, COORD_COLLECTIONS.MEETING_TYPES);
  }
}

export async function listMeetings(actor: CoordUserDoc, includeDeleted = false): Promise<MeetingDoc[]> {
  try {
    const results = new Map<string, MeetingDoc>();
    if (isDpcWideRole(actor.role)) {
      const snap = await getDocs(query(collection(db, COORD_COLLECTIONS.MEETINGS), orderBy('tanggal', 'desc'), limit(400)));
      for (const d of snap.docs) results.set(d.id, d.data() as MeetingDoc);
    } else {
      const snapAll = await getDocs(
        query(collection(db, COORD_COLLECTIONS.MEETINGS), where('villageCode', '==', ''), limit(150)),
      );
      for (const d of snapAll.docs) results.set(d.id, d.data() as MeetingDoc);
      if (actor.villageCode) {
        const snapOwn = await getDocs(
          query(collection(db, COORD_COLLECTIONS.MEETINGS), where('villageCode', '==', actor.villageCode), limit(200)),
        );
        for (const d of snapOwn.docs) results.set(d.id, d.data() as MeetingDoc);
      }
    }
    return Array.from(results.values())
      .filter((m) => includeDeleted || !m.isDeleted)
      .sort((a, b) => b.tanggal.localeCompare(a.tanggal) || b.jamMulai.localeCompare(a.jamMulai));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, COORD_COLLECTIONS.MEETINGS);
  }
}

export async function getMeetingById(meetingId: string): Promise<MeetingDoc | null> {
  try {
    const snap = await getDoc(doc(db, COORD_COLLECTIONS.MEETINGS, meetingId));
    return snap.exists() ? (snap.data() as MeetingDoc) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `${COORD_COLLECTIONS.MEETINGS}/${meetingId}`);
  }
}

export async function createMeeting(
  actor: CoordUserDoc,
  input: {
    judul: string;
    meetingTypeId: string;
    meetingTypeName: string;
    penyelenggaraId: string;
    penyelenggaraNama: string;
    tingkat: MeetingLevel;
    villageCode: string;
    villageName: string;
    tanggal: string;
    jamMulai: string;
    jamSelesai: string;
    lokasi: string;
    pimpinanNama: string;
    pimpinanUid?: string;
    moderatorNama: string;
    notulisNama: string;
    notulisUid?: string;
    targetHasil: string;
    ringkasanAgenda: string;
    status: MeetingStatus;
  },
  existingCount: number,
): Promise<MeetingDoc> {
  const id = slugifyCoordId('RPT', input.judul);
  const villageCode = isDpcWideRole(actor.role) ? cleanCoordText(input.villageCode, 64) : actor.villageCode;
  const villageName = villageCode ? cleanCoordText(input.villageName || actor.villageName, 160) : 'SEMUA';
  const nomorAgenda = generateAgendaNumber({
    tingkat: input.tingkat,
    villageCode,
    tanggal: input.tanggal,
    sequence: existingCount + 1,
  });

  const payload = {
    id,
    nomorAgenda,
    judul: cleanCoordText(input.judul, 220),
    meetingTypeId: cleanCoordText(input.meetingTypeId, 128),
    meetingTypeName: cleanCoordText(input.meetingTypeName, 160),
    penyelenggaraId: cleanCoordText(input.penyelenggaraId, 128),
    penyelenggaraNama: cleanCoordText(input.penyelenggaraNama, 160),
    tingkat: input.tingkat,
    villageCode,
    villageName,
    tanggal: cleanCoordText(input.tanggal, 10),
    jamMulai: cleanCoordText(input.jamMulai, 16),
    jamSelesai: cleanCoordText(input.jamSelesai, 16),
    lokasi: cleanCoordText(input.lokasi, 300),
    pimpinanNama: cleanCoordText(input.pimpinanNama, 160),
    pimpinanUid: cleanCoordText(input.pimpinanUid ?? '', 128),
    moderatorNama: cleanCoordText(input.moderatorNama, 160),
    notulisNama: cleanCoordText(input.notulisNama, 160),
    notulisUid: cleanCoordText(input.notulisUid ?? '', 128),
    targetHasil: cleanCoordText(input.targetHasil, 1500),
    ringkasanAgenda: cleanCoordText(input.ringkasanAgenda, 2000),
    status: input.status,
    qrToken: generateQrToken(),
    totalDiundang: 0,
    totalHadir: 0,
    isDeleted: false,
    deletedAtStr: '',
    deletedByEmail: '',
    deleteReason: '',
    sheetsSyncId: '',
    sheetsSyncedAtStr: '',
    createdByUid: actor.uid,
    createdByName: cleanCoordText(actor.namaLengkap, 160),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, COORD_COLLECTIONS.MEETINGS, id), payload);
    await logCoordAudit({
      actor,
      module: 'RAPAT',
      action: 'CREATE',
      targetId: id,
      targetLabel: `${nomorAgenda} - ${payload.judul}`,
      villageCode,
      summary: `Membuat rapat baru "${payload.judul}" (${payload.tanggal}).`,
    });
    await createCoordNotification({
      actor,
      type: 'Undangan Rapat Baru',
      title: `Rapat Baru: ${payload.judul}`,
      message: `${nomorAgenda} dijadwalkan pada ${payload.tanggal} pukul ${payload.jamMulai} WIB di ${payload.lokasi}.`,
      villageCode,
      meetingId: id,
    });
    return payload as unknown as MeetingDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${COORD_COLLECTIONS.MEETINGS}/${id}`);
  }
}

export async function updateMeeting(
  actor: CoordUserDoc,
  existing: MeetingDoc,
  patch: Partial<Pick<
    MeetingDoc,
    | 'judul' | 'meetingTypeId' | 'meetingTypeName' | 'penyelenggaraId' | 'penyelenggaraNama'
    | 'tingkat' | 'villageCode' | 'villageName' | 'tanggal' | 'jamMulai' | 'jamSelesai'
    | 'lokasi' | 'pimpinanNama' | 'pimpinanUid' | 'moderatorNama' | 'notulisNama' | 'notulisUid'
    | 'targetHasil' | 'ringkasanAgenda' | 'status' | 'totalDiundang' | 'totalHadir'
    | 'sheetsSyncId' | 'sheetsSyncedAtStr'
  >>,
): Promise<void> {
  const scheduleChanged =
    (patch.tanggal && patch.tanggal !== existing.tanggal) ||
    (patch.jamMulai && patch.jamMulai !== existing.jamMulai) ||
    (patch.lokasi && patch.lokasi !== existing.lokasi);

  try {
    await updateDoc(doc(db, COORD_COLLECTIONS.MEETINGS, existing.id), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
    await logCoordAudit({
      actor,
      module: 'RAPAT',
      action: 'UPDATE',
      targetId: existing.id,
      targetLabel: `${existing.nomorAgenda} - ${patch.judul || existing.judul}`,
      villageCode: existing.villageCode,
      summary: scheduleChanged
        ? `Perubahan jadwal/lokasi rapat "${existing.judul}".`
        : `Memperbarui data rapat "${existing.judul}".`,
    });
    if (scheduleChanged) {
      await createCoordNotification({
        actor,
        type: 'Perubahan Jadwal Rapat',
        title: `Perubahan Jadwal: ${patch.judul || existing.judul}`,
        message: `Jadwal diperbarui menjadi ${patch.tanggal || existing.tanggal} pukul ${patch.jamMulai || existing.jamMulai} WIB di ${patch.lokasi || existing.lokasi}.`,
        villageCode: existing.villageCode,
        meetingId: existing.id,
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${COORD_COLLECTIONS.MEETINGS}/${existing.id}`);
  }
}

export async function softDeleteMeeting(actor: CoordUserDoc, meeting: MeetingDoc, reason: string): Promise<void> {
  try {
    await updateDoc(doc(db, COORD_COLLECTIONS.MEETINGS, meeting.id), {
      isDeleted: true,
      deletedAtStr: nowIsoLocal(),
      deletedByEmail: actor.email,
      deleteReason: cleanCoordText(reason || 'Dihapus oleh administrator', 500),
      updatedAt: serverTimestamp(),
    });
    await logCoordAudit({
      actor,
      module: 'RAPAT',
      action: 'DELETE',
      targetId: meeting.id,
      targetLabel: `${meeting.nomorAgenda} - ${meeting.judul}`,
      villageCode: meeting.villageCode,
      summary: `Soft delete rapat "${meeting.judul}". Alasan: ${reason || '-'}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${COORD_COLLECTIONS.MEETINGS}/${meeting.id}`);
  }
}

export async function restoreMeeting(actor: CoordUserDoc, meeting: MeetingDoc): Promise<void> {
  try {
    await updateDoc(doc(db, COORD_COLLECTIONS.MEETINGS, meeting.id), {
      isDeleted: false,
      deletedAtStr: '',
      deletedByEmail: '',
      deleteReason: '',
      updatedAt: serverTimestamp(),
    });
    await logCoordAudit({
      actor,
      module: 'RAPAT',
      action: 'RESTORE',
      targetId: meeting.id,
      targetLabel: `${meeting.nomorAgenda} - ${meeting.judul}`,
      villageCode: meeting.villageCode,
      summary: `Memulihkan rapat "${meeting.judul}" dari arsip penghapusan.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${COORD_COLLECTIONS.MEETINGS}/${meeting.id}`);
  }
}

// =========================================================================
// MEETING DETAIL SUB-ENTITIES (Agendas, Invitations, Attendance, Minutes, Decisions, Docs, Photos)
// =========================================================================
export async function listMeetingAgendas(meetingId: string): Promise<MeetingAgendaDoc[]> {
  try {
    const snap = await getDocs(query(collection(db, COORD_COLLECTIONS.AGENDAS), where('meetingId', '==', meetingId), limit(100)));
    return snap.docs.map((d) => d.data() as MeetingAgendaDoc).sort((a, b) => a.urutan - b.urutan);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, COORD_COLLECTIONS.AGENDAS);
  }
}

export async function addMeetingAgenda(
  actor: CoordUserDoc,
  meeting: MeetingDoc,
  input: { urutan: number; topik: string; pembicara: string; durasiMenit: number; keterangan: string },
): Promise<MeetingAgendaDoc> {
  const id = slugifyCoordId('AGD', meeting.id.slice(-8));
  const payload = {
    id,
    meetingId: meeting.id,
    villageCode: meeting.villageCode,
    urutan: Math.max(1, Math.min(200, Math.round(input.urutan || 1))),
    topik: cleanCoordText(input.topik, 220),
    pembicara: cleanCoordText(input.pembicara, 160),
    durasiMenit: Math.max(0, Math.min(1440, Math.round(input.durasiMenit || 0))),
    keterangan: cleanCoordText(input.keterangan, 1000),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, COORD_COLLECTIONS.AGENDAS, id), payload);
    await logCoordAudit({ actor, module: 'AGENDA', action: 'CREATE', targetId: id, targetLabel: payload.topik, villageCode: meeting.villageCode, summary: `Menambah agenda "${payload.topik}" pada ${meeting.nomorAgenda}.` });
    return payload as unknown as MeetingAgendaDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${COORD_COLLECTIONS.AGENDAS}/${id}`);
  }
}

export async function deleteMeetingAgenda(actor: CoordUserDoc, agenda: MeetingAgendaDoc): Promise<void> {
  try {
    await deleteDoc(doc(db, COORD_COLLECTIONS.AGENDAS, agenda.id));
    await logCoordAudit({ actor, module: 'AGENDA', action: 'DELETE', targetId: agenda.id, targetLabel: agenda.topik, villageCode: agenda.villageCode, summary: `Menghapus agenda "${agenda.topik}".` });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${COORD_COLLECTIONS.AGENDAS}/${agenda.id}`);
  }
}

export async function listMeetingInvitations(meetingId: string): Promise<MeetingInvitationDoc[]> {
  try {
    const snap = await getDocs(query(collection(db, COORD_COLLECTIONS.INVITATIONS), where('meetingId', '==', meetingId), limit(300)));
    return snap.docs.map((d) => d.data() as MeetingInvitationDoc).sort((a, b) => a.recipientName.localeCompare(b.recipientName));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, COORD_COLLECTIONS.INVITATIONS);
  }
}

export async function addMeetingInvitations(
  actor: CoordUserDoc,
  meeting: MeetingDoc,
  recipients: Array<{
    uid?: string;
    memberId?: string;
    nama: string;
    jabatan?: string;
    phone?: string;
    email?: string;
  }>,
  currentCount: number,
): Promise<number> {
  if (recipients.length === 0) return 0;
  try {
    const batch = writeBatch(db);
    for (const r of recipients.slice(0, 80)) {
      const id = slugifyCoordId('INV', r.nama);
      batch.set(doc(db, COORD_COLLECTIONS.INVITATIONS, id), {
        id,
        meetingId: meeting.id,
        meetingTitle: meeting.judul,
        meetingDate: meeting.tanggal,
        villageCode: meeting.villageCode,
        recipientUid: cleanCoordText(r.uid ?? '', 128),
        recipientMemberId: cleanCoordText(r.memberId ?? '', 128),
        recipientName: cleanCoordText(r.nama, 160),
        recipientJabatan: cleanCoordText(r.jabatan ?? '', 160),
        recipientPhone: cleanCoordText(r.phone ?? '', 32),
        recipientEmail: cleanCoordText(r.email ?? '', 200),
        statusRsvp: 'Menunggu' as InvitationRsvpStatus,
        catatanRsvp: '',
        sentAtStr: nowIsoLocal(),
        respondedAtStr: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    batch.update(doc(db, COORD_COLLECTIONS.MEETINGS, meeting.id), {
      totalDiundang: currentCount + recipients.length,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    await logCoordAudit({
      actor,
      module: 'UNDANGAN',
      action: 'CREATE',
      targetId: meeting.id,
      targetLabel: meeting.judul,
      villageCode: meeting.villageCode,
      summary: `Mengirim ${recipients.length} undangan digital untuk ${meeting.nomorAgenda}.`,
    });
    return recipients.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, COORD_COLLECTIONS.INVITATIONS);
  }
}

export async function updateInvitationRsvp(
  inv: MeetingInvitationDoc,
  statusRsvp: InvitationRsvpStatus,
  catatanRsvp = '',
): Promise<void> {
  try {
    await updateDoc(doc(db, COORD_COLLECTIONS.INVITATIONS, inv.id), {
      statusRsvp,
      catatanRsvp: cleanCoordText(catatanRsvp, 600),
      respondedAtStr: nowIsoLocal(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${COORD_COLLECTIONS.INVITATIONS}/${inv.id}`);
  }
}

export async function deleteMeetingInvitation(actor: CoordUserDoc, meeting: MeetingDoc, inv: MeetingInvitationDoc, currentCount: number): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, COORD_COLLECTIONS.INVITATIONS, inv.id));
    batch.update(doc(db, COORD_COLLECTIONS.MEETINGS, meeting.id), {
      totalDiundang: Math.max(0, currentCount - 1),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    await logCoordAudit({ actor, module: 'UNDANGAN', action: 'DELETE', targetId: inv.id, targetLabel: inv.recipientName, villageCode: meeting.villageCode, summary: `Menghapus undangan ${inv.recipientName} dari ${meeting.nomorAgenda}.` });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${COORD_COLLECTIONS.INVITATIONS}/${inv.id}`);
  }
}

export async function listMeetingAttendance(meetingId?: string): Promise<MeetingAttendanceDoc[]> {
  try {
    const constraints: QueryConstraint[] = [];
    if (meetingId) constraints.push(where('meetingId', '==', meetingId));
    constraints.push(limit(500));
    const snap = await getDocs(query(collection(db, COORD_COLLECTIONS.ATTENDANCE), ...constraints));
    return snap.docs.map((d) => d.data() as MeetingAttendanceDoc).sort((a, b) => a.participantName.localeCompare(b.participantName));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, COORD_COLLECTIONS.ATTENDANCE);
  }
}

export async function recordMeetingAttendance(
  actor: CoordUserDoc,
  meeting: MeetingDoc,
  input: {
    participantUid?: string;
    participantMemberId?: string;
    participantName: string;
    jabatan?: string;
    organizationNama?: string;
    statusKehadiran: AttendanceStatus;
    checkInTime?: string;
    checkOutTime?: string;
    metode: 'QR Code' | 'Manual';
    keterangan?: string;
  },
  existingPresentCount: number,
): Promise<MeetingAttendanceDoc> {
  const id = slugifyCoordId('ATT', input.participantName);
  const payload = {
    id,
    meetingId: meeting.id,
    villageCode: meeting.villageCode,
    participantUid: cleanCoordText(input.participantUid ?? '', 128),
    participantMemberId: cleanCoordText(input.participantMemberId ?? '', 128),
    participantName: cleanCoordText(input.participantName, 160),
    jabatan: cleanCoordText(input.jabatan ?? '', 160),
    organizationNama: cleanCoordText(input.organizationNama ?? '', 160),
    statusKehadiran: input.statusKehadiran,
    checkInTime: cleanCoordText(input.checkInTime ?? (input.statusKehadiran === 'Hadir' || input.statusKehadiran === 'Terlambat' ? nowTimeHm() : ''), 64),
    checkOutTime: cleanCoordText(input.checkOutTime ?? '', 64),
    metode: input.metode,
    keterangan: cleanCoordText(input.keterangan ?? '', 600),
    recordedByEmail: actor.email,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  const countsAsPresent = input.statusKehadiran === 'Hadir' || input.statusKehadiran === 'Terlambat';
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, COORD_COLLECTIONS.ATTENDANCE, id), payload);
    if (countsAsPresent) {
      batch.update(doc(db, COORD_COLLECTIONS.MEETINGS, meeting.id), {
        totalHadir: existingPresentCount + 1,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    await logCoordAudit({
      actor,
      module: 'ABSENSI',
      action: 'CHECKIN',
      targetId: id,
      targetLabel: payload.participantName,
      villageCode: meeting.villageCode,
      summary: `Absensi ${payload.participantName}: ${payload.statusKehadiran} (${payload.metode}) pada ${meeting.nomorAgenda}.`,
    });
    return payload as unknown as MeetingAttendanceDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${COORD_COLLECTIONS.ATTENDANCE}/${id}`);
  }
}

export async function updateAttendanceRecord(
  actor: CoordUserDoc,
  att: MeetingAttendanceDoc,
  patch: Partial<Pick<MeetingAttendanceDoc, 'statusKehadiran' | 'checkInTime' | 'checkOutTime' | 'keterangan'>>,
): Promise<void> {
  try {
    await updateDoc(doc(db, COORD_COLLECTIONS.ATTENDANCE, att.id), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
    await logCoordAudit({
      actor,
      module: 'ABSENSI',
      action: 'UPDATE',
      targetId: att.id,
      targetLabel: att.participantName,
      villageCode: att.villageCode,
      summary: `Memperbarui absensi ${att.participantName} (${patch.statusKehadiran ?? att.statusKehadiran}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${COORD_COLLECTIONS.ATTENDANCE}/${att.id}`);
  }
}

export async function getMeetingMinutes(meetingId: string): Promise<MeetingMinutesDoc | null> {
  try {
    const snap = await getDoc(doc(db, COORD_COLLECTIONS.MINUTES, meetingId));
    return snap.exists() ? (snap.data() as MeetingMinutesDoc) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `${COORD_COLLECTIONS.MINUTES}/${meetingId}`);
  }
}

export async function saveMeetingMinutes(
  actor: CoordUserDoc,
  meeting: MeetingDoc,
  existing: MeetingMinutesDoc | null,
  input: {
    pembukaan: string;
    pokokPembahasan: string;
    penyampaianLaporan: string;
    masukanPeserta: string;
    kesimpulan: string;
    keputusanRingkas: string;
    penanggungJawab: string;
    batasWaktu: string;
    catatanTambahan: string;
    status: MinutesStatus;
    notulisName: string;
  },
): Promise<MeetingMinutesDoc> {
  const base = {
    pembukaan: cleanCoordText(input.pembukaan, 4000),
    pokokPembahasan: cleanCoordText(input.pokokPembahasan, 4000),
    penyampaianLaporan: cleanCoordText(input.penyampaianLaporan, 4000),
    masukanPeserta: cleanCoordText(input.masukanPeserta, 4000),
    kesimpulan: cleanCoordText(input.kesimpulan, 4000),
    keputusanRingkas: cleanCoordText(input.keputusanRingkas, 4000),
    penanggungJawab: cleanCoordText(input.penanggungJawab, 200),
    batasWaktu: cleanCoordText(input.batasWaktu, 10),
    catatanTambahan: cleanCoordText(input.catatanTambahan, 2000),
    status: input.status,
    notulisName: cleanCoordText(input.notulisName || actor.namaLengkap, 160),
  };

  try {
    if (!existing) {
      const payload = {
        id: meeting.id,
        meetingId: meeting.id,
        villageCode: meeting.villageCode,
        ...base,
        disahkanOlehName: '',
        disahkanOlehUid: '',
        disahkanAtStr: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, COORD_COLLECTIONS.MINUTES, meeting.id), payload);
      await logCoordAudit({ actor, module: 'NOTULEN', action: 'CREATE', targetId: meeting.id, targetLabel: meeting.judul, villageCode: meeting.villageCode, summary: `Membuat notulen rapat "${meeting.judul}".` });
      return payload as unknown as MeetingMinutesDoc;
    }
    await updateDoc(doc(db, COORD_COLLECTIONS.MINUTES, meeting.id), { ...base, updatedAt: serverTimestamp() });
    await logCoordAudit({ actor, module: 'NOTULEN', action: 'UPDATE', targetId: meeting.id, targetLabel: meeting.judul, villageCode: meeting.villageCode, summary: `Memperbarui notulen rapat "${meeting.judul}" (${base.status}).` });
    return { ...existing, ...base } as MeetingMinutesDoc;
  } catch (err) {
    handleFirestoreError(err, existing ? OperationType.UPDATE : OperationType.CREATE, `${COORD_COLLECTIONS.MINUTES}/${meeting.id}`);
  }
}

export async function approveMeetingMinutes(actor: CoordUserDoc, meeting: MeetingDoc): Promise<void> {
  try {
    await updateDoc(doc(db, COORD_COLLECTIONS.MINUTES, meeting.id), {
      status: 'Disahkan' as MinutesStatus,
      disahkanOlehName: actor.namaLengkap,
      disahkanOlehUid: actor.uid,
      disahkanAtStr: nowIsoLocal(),
      updatedAt: serverTimestamp(),
    });
    await logCoordAudit({
      actor,
      module: 'NOTULEN',
      action: 'APPROVE',
      targetId: meeting.id,
      targetLabel: meeting.judul,
      villageCode: meeting.villageCode,
      summary: `Mengesahkan notulen rapat "${meeting.judul}".`,
    });
    await createCoordNotification({
      actor,
      type: 'Pengesahan Notulen',
      title: `Notulen Disahkan: ${meeting.judul}`,
      message: `Notulen rapat ${meeting.nomorAgenda} telah disahkan oleh ${actor.namaLengkap}.`,
      villageCode: meeting.villageCode,
      meetingId: meeting.id,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${COORD_COLLECTIONS.MINUTES}/${meeting.id}`);
  }
}

// Decisions & Follow-Up Tasks
export async function listDecisions(meetingId?: string, actor?: CoordUserDoc): Promise<MeetingDecisionDoc[]> {
  try {
    const constraints: QueryConstraint[] = [];
    if (meetingId) {
      constraints.push(where('meetingId', '==', meetingId));
    } else if (actor && !isDpcWideRole(actor.role) && actor.villageCode) {
      constraints.push(where('villageCode', '==', actor.villageCode));
    }
    constraints.push(limit(400));
    const snap = await getDocs(query(collection(db, COORD_COLLECTIONS.DECISIONS), ...constraints));
    return snap.docs.map((d) => d.data() as MeetingDecisionDoc);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, COORD_COLLECTIONS.DECISIONS);
  }
}

export async function createDecision(
  actor: CoordUserDoc,
  meeting: MeetingDoc,
  input: {
    isiKeputusan: string;
    penanggungJawab: string;
    targetPenyelesaian: string;
    prioritas: TaskPriority;
    autoConvertToTask?: boolean;
  },
  currentCount: number,
): Promise<{ decision: MeetingDecisionDoc; task?: FollowUpTaskDoc }> {
  const decId = slugifyCoordId('DEC', meeting.id.slice(-8));
  const nomorKeputusan = generateDecisionNumber(meeting.nomorAgenda, currentCount + 1);
  const decisionPayload = {
    id: decId,
    meetingId: meeting.id,
    meetingTitle: meeting.judul,
    villageCode: meeting.villageCode,
    nomorKeputusan,
    isiKeputusan: cleanCoordText(input.isiKeputusan, 2000),
    penanggungJawab: cleanCoordText(input.penanggungJawab, 160),
    targetPenyelesaian: cleanCoordText(input.targetPenyelesaian, 10),
    prioritas: input.prioritas,
    convertedTaskId: '',
    createdByEmail: actor.email,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    let taskDoc: FollowUpTaskDoc | undefined;
    if (input.autoConvertToTask) {
      const taskId = slugifyCoordId('TSK', nomorKeputusan);
      decisionPayload.convertedTaskId = taskId;
      const taskPayload = {
        id: taskId,
        meetingId: meeting.id,
        meetingTitle: meeting.judul,
        decisionId: decId,
        nomorKeputusan,
        deskripsi: decisionPayload.isiKeputusan,
        penanggungJawab: decisionPayload.penanggungJawab,
        penanggungJawabUid: '',
        tingkatOrganisasi: meeting.tingkat,
        villageCode: meeting.villageCode,
        villageName: meeting.villageName,
        targetPenyelesaian: decisionPayload.targetPenyelesaian,
        prioritas: input.prioritas,
        status: 'Belum dikerjakan' as TaskStatus,
        buktiUrl: '',
        buktiCatatan: '',
        catatanEvaluasi: '',
        createdByEmail: actor.email,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      const batch = writeBatch(db);
      batch.set(doc(db, COORD_COLLECTIONS.DECISIONS, decId), decisionPayload);
      batch.set(doc(db, COORD_COLLECTIONS.TASKS, taskId), taskPayload);
      await batch.commit();
      taskDoc = taskPayload as unknown as FollowUpTaskDoc;
    } else {
      await setDoc(doc(db, COORD_COLLECTIONS.DECISIONS, decId), decisionPayload);
    }

    await logCoordAudit({
      actor,
      module: 'KEPUTUSAN',
      action: 'CREATE',
      targetId: decId,
      targetLabel: nomorKeputusan,
      villageCode: meeting.villageCode,
      summary: `Mencatat keputusan ${nomorKeputusan} pada rapat "${meeting.judul}".`,
    });
    await createCoordNotification({
      actor,
      type: 'Keputusan Rapat Baru',
      title: `Keputusan Baru ${nomorKeputusan}`,
      message: decisionPayload.isiKeputusan.slice(0, 200),
      villageCode: meeting.villageCode,
      meetingId: meeting.id,
      taskId: decisionPayload.convertedTaskId,
    });
    return { decision: decisionPayload as unknown as MeetingDecisionDoc, task: taskDoc };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${COORD_COLLECTIONS.DECISIONS}/${decId}`);
  }
}

export async function listFollowUpTasks(actor: CoordUserDoc, meetingId?: string): Promise<FollowUpTaskDoc[]> {
  try {
    const constraints: QueryConstraint[] = [];
    if (meetingId) {
      constraints.push(where('meetingId', '==', meetingId));
    } else if (!isDpcWideRole(actor.role) && actor.villageCode) {
      constraints.push(where('villageCode', '==', actor.villageCode));
    }
    constraints.push(limit(400));
    const snap = await getDocs(query(collection(db, COORD_COLLECTIONS.TASKS), ...constraints));
    return snap.docs.map((d) => d.data() as FollowUpTaskDoc).sort((a, b) => (a.targetPenyelesaian || '9999').localeCompare(b.targetPenyelesaian || '9999'));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, COORD_COLLECTIONS.TASKS);
  }
}

export async function convertDecisionToTask(actor: CoordUserDoc, meeting: MeetingDoc, decision: MeetingDecisionDoc): Promise<FollowUpTaskDoc> {
  const taskId = slugifyCoordId('TSK', decision.nomorKeputusan);
  const taskPayload = {
    id: taskId,
    meetingId: meeting.id,
    meetingTitle: meeting.judul,
    decisionId: decision.id,
    nomorKeputusan: decision.nomorKeputusan,
    deskripsi: decision.isiKeputusan,
    penanggungJawab: decision.penanggungJawab,
    penanggungJawabUid: '',
    tingkatOrganisasi: meeting.tingkat,
    villageCode: meeting.villageCode,
    villageName: meeting.villageName,
    targetPenyelesaian: decision.targetPenyelesaian,
    prioritas: decision.prioritas,
    status: 'Belum dikerjakan' as TaskStatus,
    buktiUrl: '',
    buktiCatatan: '',
    catatanEvaluasi: '',
    createdByEmail: actor.email,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, COORD_COLLECTIONS.TASKS, taskId), taskPayload);
    batch.update(doc(db, COORD_COLLECTIONS.DECISIONS, decision.id), {
      convertedTaskId: taskId,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    await logCoordAudit({ actor, module: 'TINDAK_LANJUT', action: 'CREATE', targetId: taskId, targetLabel: decision.nomorKeputusan, villageCode: meeting.villageCode, summary: `Mengonversi keputusan ${decision.nomorKeputusan} menjadi tugas tindak lanjut.` });
    await createCoordNotification({ actor, type: 'Tugas Tindak Lanjut', title: `Tugas Baru: ${decision.nomorKeputusan}`, message: decision.isiKeputusan.slice(0, 200), villageCode: meeting.villageCode, meetingId: meeting.id, taskId });
    return taskPayload as unknown as FollowUpTaskDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `${COORD_COLLECTIONS.TASKS}/${taskId}`);
  }
}

export async function updateFollowUpTask(
  actor: CoordUserDoc,
  task: FollowUpTaskDoc,
  patch: Partial<Pick<FollowUpTaskDoc, 'deskripsi' | 'penanggungJawab' | 'tingkatOrganisasi' | 'targetPenyelesaian' | 'prioritas' | 'status' | 'buktiUrl' | 'buktiCatatan' | 'catatanEvaluasi'>>,
): Promise<void> {
  if (patch.buktiUrl && !isValidSafeHttpsUrl(patch.buktiUrl)) {
    throw new Error('URL bukti harus diawali https:// atau http:// yang valid.');
  }
  try {
    await updateDoc(doc(db, COORD_COLLECTIONS.TASKS, task.id), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
    await logCoordAudit({ actor, module: 'TINDAK_LANJUT', action: 'UPDATE', targetId: task.id, targetLabel: task.nomorKeputusan || task.deskripsi.slice(0, 40), villageCode: task.villageCode, summary: `Memperbarui tugas tindak lanjut menjadi status "${patch.status ?? task.status}".` });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${COORD_COLLECTIONS.TASKS}/${task.id}`);
  }
}

export async function createDirectFollowUpTask(
  actor: CoordUserDoc,
  meeting: MeetingDoc,
  input: {
    nomorKeputusan: string;
    deskripsi: string;
    penanggungJawab: string;
    tingkatOrganisasi: string;
    targetPenyelesaian: string;
    prioritas: TaskPriority;
  },
): Promise<FollowUpTaskDoc> {
  const id = slugifyCoordId('TSK', input.nomorKeputusan || input.deskripsi);
  const payload = {
    id,
    meetingId: meeting.id,
    meetingTitle: meeting.judul,
    decisionId: '',
    nomorKeputusan: cleanCoordText(input.nomorKeputusan || 'TL-MANUAL', 80),
    deskripsi: cleanCoordText(input.deskripsi, 2000),
    penanggungJawab: cleanCoordText(input.penanggungJawab, 160),
    penanggungJawabUid: '',
    tingkatOrganisasi: cleanCoordText(input.tingkatOrganisasi || meeting.tingkat, 80),
    villageCode: meeting.villageCode,
    villageName: meeting.villageName,
    targetPenyelesaian: cleanCoordText(input.targetPenyelesaian, 10),
    prioritas: input.prioritas,
    status: 'Belum dikerjakan' as TaskStatus,
    buktiUrl: '',
    buktiCatatan: '',
    catatanEvaluasi: '',
    createdByEmail: actor.email,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, COORD_COLLECTIONS.TASKS, id), payload);
    await logCoordAudit({ actor, module: 'TINDAK_LANJUT', action: 'CREATE', targetId: id, targetLabel: payload.nomorKeputusan, villageCode: meeting.villageCode, summary: `Menambah tugas tindak lanjut manual "${payload.deskripsi.slice(0, 60)}".` });
    await createCoordNotification({ actor, type: 'Tugas Tindak Lanjut', title: `Tugas Baru: ${payload.nomorKeputusan}`, message: payload.deskripsi.slice(0, 200), villageCode: meeting.villageCode, meetingId: meeting.id, taskId: id });
    return payload as unknown as FollowUpTaskDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${COORD_COLLECTIONS.TASKS}/${id}`);
  }
}

// Documents & Photos (safe HTTPS URL metadata only — zero blobs in Firestore)
export async function listMeetingDocuments(meetingId: string): Promise<MeetingDocumentDoc[]> {
  try {
    const snap = await getDocs(query(collection(db, COORD_COLLECTIONS.DOCUMENTS), where('meetingId', '==', meetingId), limit(100)));
    return snap.docs.map((d) => d.data() as MeetingDocumentDoc);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, COORD_COLLECTIONS.DOCUMENTS);
  }
}

export async function addMeetingDocument(
  actor: CoordUserDoc,
  meeting: MeetingDoc,
  input: { namaDokumen: string; kategori: MeetingDocumentDoc['kategori']; url: string; deskripsi: string },
): Promise<MeetingDocumentDoc> {
  if (!isValidSafeHttpsUrl(input.url)) {
    throw new Error('URL dokumen harus diawali https:// atau http:// yang valid (mis. Google Drive).');
  }
  const id = slugifyCoordId('DOC', input.namaDokumen);
  const payload = {
    id,
    meetingId: meeting.id,
    villageCode: meeting.villageCode,
    namaDokumen: cleanCoordText(input.namaDokumen, 220),
    kategori: input.kategori,
    url: input.url.trim().slice(0, 500),
    deskripsi: cleanCoordText(input.deskripsi, 1000),
    uploadedByEmail: actor.email,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, COORD_COLLECTIONS.DOCUMENTS, id), payload);
    await logCoordAudit({ actor, module: 'DOKUMEN', action: 'CREATE', targetId: id, targetLabel: payload.namaDokumen, villageCode: meeting.villageCode, summary: `Menambahkan tautan dokumen "${payload.namaDokumen}".` });
    return payload as unknown as MeetingDocumentDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${COORD_COLLECTIONS.DOCUMENTS}/${id}`);
  }
}

export async function deleteMeetingDocument(actor: CoordUserDoc, docRec: MeetingDocumentDoc): Promise<void> {
  try {
    await deleteDoc(doc(db, COORD_COLLECTIONS.DOCUMENTS, docRec.id));
    await logCoordAudit({ actor, module: 'DOKUMEN', action: 'DELETE', targetId: docRec.id, targetLabel: docRec.namaDokumen, villageCode: docRec.villageCode, summary: `Menghapus dokumen "${docRec.namaDokumen}".` });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${COORD_COLLECTIONS.DOCUMENTS}/${docRec.id}`);
  }
}

export async function listMeetingPhotos(meetingId: string): Promise<MeetingPhotoDoc[]> {
  try {
    const snap = await getDocs(query(collection(db, COORD_COLLECTIONS.PHOTOS), where('meetingId', '==', meetingId), limit(100)));
    return snap.docs.map((d) => d.data() as MeetingPhotoDoc);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, COORD_COLLECTIONS.PHOTOS);
  }
}

export async function addMeetingPhoto(
  actor: CoordUserDoc,
  meeting: MeetingDoc,
  input: { judul: string; url: string; keterangan: string },
): Promise<MeetingPhotoDoc> {
  if (!isValidSafeHttpsUrl(input.url)) {
    throw new Error('URL foto harus diawali https:// atau http:// yang valid.');
  }
  const id = slugifyCoordId('PHO', input.judul);
  const payload = {
    id,
    meetingId: meeting.id,
    villageCode: meeting.villageCode,
    judul: cleanCoordText(input.judul, 220),
    url: input.url.trim().slice(0, 500),
    keterangan: cleanCoordText(input.keterangan, 1000),
    uploadedByEmail: actor.email,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, COORD_COLLECTIONS.PHOTOS, id), payload);
    await logCoordAudit({ actor, module: 'FOTO', action: 'CREATE', targetId: id, targetLabel: payload.judul, villageCode: meeting.villageCode, summary: `Menambahkan foto dokumentasi "${payload.judul}".` });
    return payload as unknown as MeetingPhotoDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${COORD_COLLECTIONS.PHOTOS}/${id}`);
  }
}

export async function deleteMeetingPhoto(actor: CoordUserDoc, photo: MeetingPhotoDoc): Promise<void> {
  try {
    await deleteDoc(doc(db, COORD_COLLECTIONS.PHOTOS, photo.id));
    await logCoordAudit({ actor, module: 'FOTO', action: 'DELETE', targetId: photo.id, targetLabel: photo.judul, villageCode: photo.villageCode, summary: `Menghapus foto "${photo.judul}".` });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${COORD_COLLECTIONS.PHOTOS}/${photo.id}`);
  }
}

// =========================================================================
// AUDIT LOGS & NOTIFICATIONS
// =========================================================================
export async function listCoordAuditLogs(maxCount = 200): Promise<CoordAuditLogDoc[]> {
  try {
    const snap = await getDocs(
      query(collection(db, COORD_COLLECTIONS.AUDIT_LOGS), orderBy('createdAt', 'desc'), limit(Math.min(maxCount, 400))),
    );
    return snap.docs.map((d) => d.data() as CoordAuditLogDoc);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, COORD_COLLECTIONS.AUDIT_LOGS);
  }
}

export async function listCoordNotifications(actor: CoordUserDoc): Promise<CoordNotificationDoc[]> {
  try {
    const results = new Map<string, CoordNotificationDoc>();
    if (isDpcWideRole(actor.role)) {
      const snap = await getDocs(
        query(collection(db, COORD_COLLECTIONS.NOTIFICATIONS), orderBy('createdAt', 'desc'), limit(100)),
      );
      for (const d of snap.docs) results.set(d.id, d.data() as CoordNotificationDoc);
    } else {
      const snapAll = await getDocs(
        query(collection(db, COORD_COLLECTIONS.NOTIFICATIONS), where('villageCode', '==', ''), limit(50)),
      );
      for (const d of snapAll.docs) results.set(d.id, d.data() as CoordNotificationDoc);
      if (actor.villageCode) {
        const snapV = await getDocs(
          query(collection(db, COORD_COLLECTIONS.NOTIFICATIONS), where('villageCode', '==', actor.villageCode), limit(50)),
        );
        for (const d of snapV.docs) results.set(d.id, d.data() as CoordNotificationDoc);
      }
    }
    return Array.from(results.values()).sort((a, b) => {
      const ta = a.createdAt?.toMillis?.() ?? 0;
      const tb = b.createdAt?.toMillis?.() ?? 0;
      return tb - ta;
    });
  } catch {
    return [];
  }
}

export async function markNotificationRead(actor: CoordUserDoc, notif: CoordNotificationDoc): Promise<void> {
  if (notif.isReadByUids.includes(actor.uid)) return;
  try {
    const next = [...notif.isReadByUids, actor.uid].slice(-100);
    await updateDoc(doc(db, COORD_COLLECTIONS.NOTIFICATIONS, notif.id), {
      isReadByUids: next,
    });
  } catch {
    // Non-blocking
  }
}

// =========================================================================
// CONTROLLED, DEDUPLICATED GOOGLE SHEETS SYNC
// Pushes meeting summaries from Firestore to existing Google Sheets RAPAT tab
// without duplicating existing rows!
// =========================================================================
export async function syncMeetingsToGoogleSheets(
  actor: CoordUserDoc,
  meetings: MeetingDoc[],
): Promise<{ created: number; updated: number; skipped: number }> {
  const existingRes = await apiRequest<{ rows: RapatRecord[] }>('/rapat');
  const existingRows = existingRes.rows || [];

  const byId = new Map<string, RapatRecord>();
  const byTitleDate = new Map<string, RapatRecord>();
  for (const r of existingRows) {
    byId.set(r.idRapat, r);
    byTitleDate.set(`${r.judulRapat.trim().toLowerCase()}|${r.tanggal}`, r);
  }

  let created = 0;
  let updated = 0;
  let skipped = 0;

  for (const m of meetings.filter((x) => !x.isDeleted)) {
    const key = `${m.judul.trim().toLowerCase()}|${m.tanggal}`;
    const matched = (m.sheetsSyncId && byId.get(m.sheetsSyncId)) || byTitleDate.get(key);
    const body = {
      judulRapat: m.judul,
      jenisRapat: m.meetingTypeName,
      tanggal: m.tanggal,
      waktu: `${m.jamMulai}${m.jamSelesai ? ` - ${m.jamSelesai}` : ''}`,
      tempat: m.lokasi,
      tingkat: m.tingkat === 'DPRt' ? 'DPRt' : 'DPC',
      desaKelurahan: m.villageName || 'SEMUA',
      agenda: `[${m.nomorAgenda}] ${m.ringkasanAgenda || m.targetHasil}`.trim(),
      hasilRapat: m.targetHasil || '',
      notulen: `Tersinkronisasi dari Modul Koordinasi & Rapat (${m.nomorAgenda}).`,
      statusRapat: m.status === 'Berlangsung' ? 'Berlangsung' : m.status === 'Selesai' ? 'Selesai' : m.status === 'Dibatalkan' ? 'Dibatalkan' : 'Terjadwal',
      penanggungJawab: m.pimpinanNama || m.createdByName,
    };

    try {
      if (matched) {
        await apiRequest(`/rapat/${encodeURIComponent(matched.idRapat)}`, {
          method: 'PUT',
          body,
        });
        await updateDoc(doc(db, COORD_COLLECTIONS.MEETINGS, m.id), {
          sheetsSyncId: matched.idRapat,
          sheetsSyncedAtStr: nowIsoLocal(),
          updatedAt: serverTimestamp(),
        });
        updated++;
      } else {
        const createdRes = await apiRequest<{ row: RapatRecord }>('/rapat', {
          method: 'POST',
          body,
        });
        if (createdRes?.row?.idRapat) {
          await updateDoc(doc(db, COORD_COLLECTIONS.MEETINGS, m.id), {
            sheetsSyncId: createdRes.row.idRapat,
            sheetsSyncedAtStr: nowIsoLocal(),
            updatedAt: serverTimestamp(),
          });
        }
        created++;
      }
    } catch {
      skipped++;
    }
  }

  await logCoordAudit({
    actor,
    module: 'SYNC_SHEETS',
    action: 'SYNC',
    targetId: 'GOOGLE_SHEETS_RAPAT',
    targetLabel: 'Sinkronisasi Tab RAPAT',
    summary: `Sinkronisasi terkontrol ke Google Sheets: ${created} baru, ${updated} diperbarui, ${skipped} dilewati.`,
  });

  return { created, updated, skipped };
}
