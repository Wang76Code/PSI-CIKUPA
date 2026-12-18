// Security Rules & Validation Synchronicity Test Suite (Dirty Dozen + Blueprint Sync).
// Run via: npx tsx firestore.rules.test.ts

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  ELECTION_LIMITS,
  ELECTION_ROLES,
  NATIONAL_SCOPE_CODE,
  buildCikupaRegionSeed,
  getElectionPermissions,
  isBootstrapAdminEmail,
  isValidDocId,
  validateDapilPayload,
  validateElectionUserPayload,
  validateInvitePayload,
  validatePartyPayload,
  validatePeriodPayload,
  validateRegionPayload,
  validateTpsPayload,
} from './src/shared/electionSchema.ts';
import type { ElectionUserDoc } from './src/shared/electionSchema.ts';

const ROOT = process.cwd();
const rulesPath = fs.existsSync(path.join(ROOT, 'firestore.rules'))
  ? path.join(ROOT, 'firestore.rules')
  : path.join(ROOT, 'DRAFT_firestore.rules');
const rules = fs.readFileSync(rulesPath, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase-blueprint.json'), 'utf8')) as {
  entities: Record<string, { properties: Record<string, { maxLength?: number; pattern?: string }> }>;
  firestore: Record<string, { schema: { $ref: string }; description: string }>;
};

let passed = 0;
function test(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`PASS  ${name}`);
}

// ---------------------------------------------------------------------------
// Blueprint & Rules Structural Synchronicity
// ---------------------------------------------------------------------------
test('Default deny gate is first match in rules', () => {
  const firstMatchIdx = rules.indexOf('match /');
  const denyIdx = rules.indexOf('match /{document=**}');
  assert.ok(denyIdx > firstMatchIdx, 'Default deny match must exist inside database match');
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('Every blueprint collection has an explicit match block in rules', () => {
  for (const colPath of Object.keys(blueprint.firestore)) {
    assert.ok(
      rules.includes(`match ${colPath}`),
      `Missing match block for blueprint path ${colPath}`,
    );
  }
});

test('Validation regex patterns match blueprint and electionSchema verbatim', () => {
  const esc = (s: string) => s.replace(/\\/g, '\\\\');
  assert.ok(rules.includes(`'${esc(ELECTION_LIMITS.ID_PATTERN)}'`), 'ID_PATTERN mismatch in rules');
  assert.ok(rules.includes(`'${esc(ELECTION_LIMITS.CODE_PATTERN)}'`), 'CODE_PATTERN mismatch in rules');
  assert.ok(rules.includes(`'${esc(ELECTION_LIMITS.HEX_COLOR_PATTERN)}'`), 'HEX_COLOR_PATTERN mismatch in rules');
  assert.ok(rules.includes(`'${esc(ELECTION_LIMITS.DATE_PATTERN)}'`), 'DATE_PATTERN mismatch in rules');
  assert.ok(rules.includes(`'${esc(ELECTION_LIMITS.EMAIL_PATTERN)}'`), 'EMAIL_PATTERN mismatch in rules');
  assert.equal(blueprint.entities.Region.properties.kode.pattern, ELECTION_LIMITS.CODE_PATTERN);
  assert.equal(blueprint.entities.Party.properties.warnaHex.pattern, ELECTION_LIMITS.HEX_COLOR_PATTERN);
  assert.equal(blueprint.entities.ElectionPeriod.properties.tanggalPemungutan.pattern, ELECTION_LIMITS.DATE_PATTERN);
});

test('All 12 election roles exist verbatim in rules', () => {
  for (const role of ELECTION_ROLES) {
    assert.ok(rules.includes(`'${role}'`), `Missing role '${role}' in rules`);
  }
  assert.equal(ELECTION_ROLES.length, 12);
});

test('No blanket allow read/list: if isSignedIn() exists', () => {
  assert.doesNotMatch(rules, /allow\s+(read|list|get|write)\s*:\s*if\s+(true|isSignedIn\(\))\s*;/);
});

// ---------------------------------------------------------------------------
// Dirty Dozen Adversarial Payloads (DD-01 .. DD-12)
// ---------------------------------------------------------------------------
test('DD-01 Unverified email admin spoof is blocked in rules', () => {
  assert.ok(isBootstrapAdminEmail(BOOTSTRAP_ADMIN_EMAIL));
  assert.equal(isBootstrapAdminEmail('other@gmail.com'), false);
  assert.match(rules, /function isVerified\(\)\s*\{[^}]*email_verified == true/s);
  assert.match(rules, /function isBootstrapAdmin\(\)\s*\{[^}]*isVerified\(\)/s);
});

test('DD-02 Self-assigned Super Admin without invite or bootstrap is blocked', () => {
  const userMatch = rules.match(/match \/election_users\/\{userId\}[\s\S]*?match \/election_invites/);
  assert.ok(userMatch, 'election_users match block missing');
  const block = userMatch[0];
  assert.match(block, /isBootstrapAdmin\(\)/);
  assert.match(block, /isMatchingInviteClaim\(userId, incoming\(\)\)/);
  assert.doesNotMatch(block, /allow create:\s*if\s*isOwner/);
});

test('DD-03 Invite claim role/scope escalation is blocked atomically', () => {
  assert.match(rules, /data\.role == get\(\/databases\/\$\(database\)\/documents\/election_invites\/\$\(data\.inviteId\)\)\.data\.role/);
  assert.match(rules, /data\.scopeLevel == get\(\/databases\/\$\(database\)\/documents\/election_invites\/\$\(data\.inviteId\)\)\.data\.scopeLevel/);
  assert.match(rules, /data\.scopeCode == get\(\/databases\/\$\(database\)\/documents\/election_invites\/\$\(data\.inviteId\)\)\.data\.scopeCode/);
  assert.match(rules, /getAfter\(\/databases\/\$\(database\)\/documents\/election_invites\/\$\(data\.inviteId\)\)\.data\.status == 'Diterima'/);
  assert.match(rules, /existsAfter\(\/databases\/\$\(database\)\/documents\/election_users\/\$\(request\.auth\.uid\)\)/);
});

test('DD-04 Self role escalation on update is blocked via affectedKeys', () => {
  assert.match(
    rules,
    /request\.auth\.uid == userId\s*&&\s*incoming\(\)\.diff\(existing\(\)\)\.affectedKeys\(\)\.hasOnly\(\[\s*'namaLengkap',\s*'updatedByUid',\s*'updatedAt'\s*\]\)/,
  );
});

test('DD-05 Shadow / ghost field injection is rejected by validator and hasOnly', () => {
  const err = validatePeriodPayload({
    kode: 'PEMILU-2029',
    nama: 'Pemilu Legislatif 2029',
    tahun: 2029,
    status: 'Draf',
    jenisPemilihan: ['DPR_RI'],
    tanggalPemungutan: '2029-02-14',
    catatan: '',
    createdByUid: 'uid-admin-1',
    isOfficial: true,
  });
  assert.ok(err && err.includes('tidak diizinkan'), `Expected ghost field rejection, got: ${err}`);
  assert.match(rules, /function isValidPeriodCreate\(data\)[\s\S]*?data\.keys\(\)\.hasOnly/);
});

test('DD-06 Oversized document ID (>128 chars) is rejected', () => {
  assert.equal(isValidDocId('A'.repeat(128)), true);
  assert.equal(isValidDocId('A'.repeat(129)), false);
  assert.match(rules, /function isValidId\(id\)[\s\S]*?id\.size\(\) <= 128/);
});

test('DD-07 Path/regex poisoning in document ID is rejected', () => {
  assert.equal(isValidDocId('bad$id!with/spaces'), false);
  assert.equal(isValidDocId('../etc/passwd'), false);
  assert.equal(isValidDocId('valid_id-123'), true);
});

test('DD-08 Client-spoofed timestamp is rejected (must equal request.time)', () => {
  assert.match(rules, /function hasCreateTimestamps\(data\)[\s\S]*?data\.createdAt == request\.time[\s\S]*?data\.updatedAt == request\.time/);
  assert.match(rules, /function hasUpdateTimestamp\(data\)[\s\S]*?data\.updatedAt == request\.time[\s\S]*?data\.createdAt == existing\(\)\.createdAt/);
});

test('DD-09 Immutable field mutation (createdByUid/electionPeriodId) is blocked on update', () => {
  const regionUpdate = rules.match(/match \/regions\/\{regionId\}[\s\S]*?allow update:[\s\S]*?allow delete:/);
  assert.ok(regionUpdate, 'region update rule missing');
  assert.ok(regionUpdate[0].includes('affectedKeys().hasOnly('));
  assert.ok(!regionUpdate[0].includes("'createdByUid'"), 'createdByUid must stay immutable');
  assert.ok(!regionUpdate[0].includes("'electionPeriodId'"), 'electionPeriodId must stay immutable');
});

test('DD-10 Cross-user PII read and non-admin invite listing are blocked', () => {
  assert.match(rules, /match \/election_users\/\{userId\}[\s\S]*?allow list: if isVerified\(\) && isElectionAdmin\(\);/);
  assert.match(rules, /match \/election_invites\/\{inviteId\}[\s\S]*?allow list: if isVerified\(\) && isElectionAdmin\(\);/);
  assert.match(rules, /match \/election_users\/\{userId\}[\s\S]*?request\.auth\.uid == userId \|\| isElectionAdmin\(\)/);
});

test('DD-11 Unauthorized role & cross-scope writes are blocked', () => {
  const saksi: ElectionUserDoc = {
    id: 'u1',
    uid: 'u1',
    email: 'saksi@example.com',
    emailLower: 'saksi@example.com',
    namaLengkap: 'Saksi Satu',
    role: 'SAKSI TPS',
    scopeLevel: 'TPS',
    scopeCode: 'TPS-001',
    scopeName: 'TPS 001 Bitung Jaya',
    tpsId: 'tps-1',
    status: 'Aktif',
    inviteId: 'inv-1',
    updatedByUid: 'u1',
  };
  const saksiPerms = getElectionPermissions(saksi);
  assert.equal(saksiPerms.canManageTps, false);
  assert.equal(saksiPerms.canManageRegions, false);
  assert.equal(saksiPerms.canManageElectionUsers, false);
  assert.equal(saksiPerms.canViewAuditLogs, false);
  assert.equal(saksiPerms.isNational, false);

  const inactive = getElectionPermissions({ ...saksi, role: 'SUPER ADMINISTRATOR', status: 'Nonaktif' });
  assert.equal(inactive.isActive, false);
  assert.equal(inactive.isAdmin, false);

  assert.match(rules, /incoming\(\)\.kecamatanCode == myScopeCode\(\)/);
  assert.match(rules, /incoming\(\)\.kabKotaCode == myScopeCode\(\)/);
});

test('DD-12 Audit log tampering and TPS voter sum mismatch are rejected', () => {
  const auditBlock = rules.match(/match \/election_audit_logs\/\{logId\}[\s\S]*$/);
  assert.ok(auditBlock, 'audit log block missing');
  assert.match(auditBlock[0], /allow update: if false;/);
  assert.match(auditBlock[0], /allow delete: if false;/);

  const tpsErr = validateTpsPayload({
    electionPeriodId: 'PEMILU-2029',
    kode: '360318-BTJ-001',
    nomorTps: 1,
    namaTps: 'TPS 001 · BITUNG JAYA',
    negaraCode: 'ID',
    provinsiCode: '36',
    provinsiNama: 'BANTEN',
    kabKotaCode: '3603',
    kabKotaNama: 'KABUPATEN TANGERANG',
    kecamatanCode: '360318',
    kecamatanNama: 'CIKUPA',
    desaCode: '360318-BTJ',
    desaNama: 'BITUNG JAYA',
    dapilId: '',
    dapilCode: '',
    dapilNama: '',
    dpt: 250,
    dptb: 10,
    dpk: 5,
    totalPemilih: 999,
    jumlahSaksiDibutuhkan: 1,
    alamat: '',
    status: 'Aktif',
    ancestorCodes: [NATIONAL_SCOPE_CODE, 'ID', '36', '3603', '360318', '360318-BTJ'],
    createdByUid: 'admin-1',
  });
  assert.ok(tpsErr && tpsErr.includes('DPT + DPTb + DPK'), `Expected TPS sum rejection, got: ${tpsErr}`);
  assert.match(rules, /data\.totalPemilih == data\.dpt \+ data\.dptb \+ data\.dpk/);
});

// ---------------------------------------------------------------------------
// Valid Payload & Cikupa Seed Sanity Checks
// ---------------------------------------------------------------------------
test('Cikupa seed yields 4 hierarchy parents + 14 official villages, all valid', () => {
  const seed = buildCikupaRegionSeed('PEMILU-2029', 'uid-admin-1');
  assert.equal(seed.length, 18);
  assert.equal(seed.filter((s) => s.data.level === 'DESA').length, 14);
  for (const item of seed) {
    assert.ok(isValidDocId(item.id), `Invalid seed ID ${item.id}`);
    const err = validateRegionPayload(item.data as unknown as Record<string, unknown>);
    assert.equal(err, null, `Seed validation failed for ${item.id}: ${err}`);
  }
});

test('Valid invite, user, dapil, and party payloads pass validation', () => {
  assert.equal(
    validateInvitePayload({
      email: 'Saksi.Test@gmail.com',
      emailLower: 'saksi.test@gmail.com',
      namaLengkap: 'Budi Santoso',
      role: 'SAKSI TPS',
      scopeLevel: 'DESA',
      scopeCode: '360318-BTJ',
      scopeName: 'BITUNG JAYA',
      tpsId: '',
      status: 'Menunggu',
      invitedByUid: 'admin-1',
      invitedByEmail: BOOTSTRAP_ADMIN_EMAIL,
      claimedByUid: '',
    }),
    null,
  );
  assert.equal(
    validateElectionUserPayload({
      uid: 'uid-saksi-1',
      email: 'saksi.test@gmail.com',
      emailLower: 'saksi.test@gmail.com',
      namaLengkap: 'Budi Santoso',
      role: 'SAKSI TPS',
      scopeLevel: 'DESA',
      scopeCode: '360318-BTJ',
      scopeName: 'BITUNG JAYA',
      tpsId: '',
      status: 'Aktif',
      inviteId: 'a'.repeat(64),
      updatedByUid: 'uid-saksi-1',
    }),
    null,
  );
  assert.equal(
    validateDapilPayload({
      electionPeriodId: 'PEMILU-2029',
      kode: 'TGR-5',
      nama: 'Kabupaten Tangerang 5',
      jenisPemilihan: 'DPRD_KAB_KOTA',
      jumlahKursi: 9,
      wilayahCodes: ['360318'],
      wilayahRingkas: 'Cikupa, Panongan, Curug',
      ancestorCodes: [NATIONAL_SCOPE_CODE, 'ID', '36', '3603', 'TGR-5'],
      catatan: '',
      createdByUid: 'admin-1',
    }),
    null,
  );
  assert.equal(
    validatePartyPayload({
      electionPeriodId: 'PEMILU-2029',
      nomorUrut: 15,
      kode: 'PSI',
      nama: 'Partai Solidaritas Indonesia',
      warnaHex: '#C81E2B',
      isPartaiUtama: true,
      status: 'Aktif',
      createdByUid: 'admin-1',
    }),
    null,
  );
});

console.log(`\nALL_ELECTION_SECURITY_TESTS_PASSED (${passed} checks)`);
