# Security Specification — SIMO PSI Election Modules (Gelombang 1)

## Core Security Invariants (The Eight Pillars)
1. **Default Deny:** Top-level `match /{document=**} { allow read, write: if false; }` rejects any unspecified path.
2. **Verified Identity:** Every authenticated election operation requires `request.auth != null && request.auth.token.email_verified == true`.
3. **Bootstrap Admin Isolation:** Only `indo.betta.world@gmail.com` with `email_verified == true` may bootstrap the initial `SUPER ADMINISTRATOR` profile for their own UID.
4. **Zero-Trust Invite Onboarding (Atomicity):** Pre-registered users are stored in `election_invites/{sha256(emailLower)}`. Claiming an invite creates `election_users/{uid}` and marks the invite `Diterima` inside a single atomic `writeBatch` enforced via `get()` + `getAfter()` + `existsAfter()`. Role, scopeLevel, scopeCode, scopeName, and tpsId must match the invite document verbatim.
5. **PII Isolation:** `election_users` and `election_invites` contain email addresses. Reads are restricted to owner (`request.auth.uid == userId` / matching verified `emailLower`) or election admins (`SUPER ADMINISTRATOR`, `ADMINISTRATOR PARTAI`). Non-admins cannot `list` either collection.
6. **Scoped Queries:** `regions`, `dapils`, and `tps` store bounded `ancestorCodes` (`size <= 12`, index `0 == 'NASIONAL'`). Non-national users can only `get` or `list` records whose `ancestorCodes` contains their verified `scopeCode` (and scoped regional admins can only mutate within their assigned `scopeCode`).
7. **Strict Validation Blueprints:** Every `create` enforces `hasAll` and `hasOnly` (blocking shadow/ghost fields), exact `maxLength`/regex patterns matching `firebase-blueprint.json`, bounded array lengths, and `request.time` server timestamps. Every `update` restricts mutable fields via `affectedKeys().hasOnly(...)` and guards immutable fields (`createdAt`, `createdByUid`, `uid`, `emailLower`, `electionPeriodId`).
8. **Path Variable Hardening:** Every single-document `get`, `create`, `update`, and `delete` checks `isValidId(docId)` (`^[a-zA-Z0-9_\-]+$`, 1–128 chars). `list` rules omit `isValidId`.
9. **Immutable Audit Trail:** `election_audit_logs` is append-only (`allow update: if false; allow delete: if false;`). Only admins, `AUDITOR`, and `KETUA BAPILU` may read audit logs.
10. **Vote/Voter Arithmetic Integrity:** `tps.totalPemilih == tps.dpt + tps.dptb + tps.dpk` is enforced at both UI validation and Firestore rule layers.

## Dirty Dozen Adversarial Payloads (12 Must-Fail Scenarios)
1. **DD-01 Unverified Email Admin Spoof:** Caller presents `email: 'indo.betta.world@gmail.com'` with `email_verified: false` attempting bootstrap or admin write -> DENY.
2. **DD-02 Self-Assigned Super Admin on Create:** Regular user without matching invite creates `election_users/{uid}` with `role: 'SUPER ADMINISTRATOR'` -> DENY.
3. **DD-03 Invite Claim Role Escalation:** User invited as `SAKSI TPS` (`DESA: 360318-BTJ`) submits atomic batch setting `role: 'ADMIN BAPILU'` or `scopeCode: 'NASIONAL'` -> DENY.
4. **DD-04 Self Role Escalation on Update:** Active `SAKSI TPS` updates own `election_users/{uid}` with `role: 'SUPER ADMINISTRATOR'` or `status: 'Aktif'` -> DENY (self-update only allows `namaLengkap` and `updatedAt`).
5. **DD-05 Shadow / Ghost Field Injection:** Authenticated admin creates `election_periods/{id}` with extra field `isOfficial: true` or `bypass: 1` -> DENY (`hasOnly` rejects).
6. **DD-06 Oversized Document ID (>128 chars):** Caller writes `regions/${'A'.repeat(129)}` -> DENY (`isValidId` rejects).
7. **DD-07 Path/Regex Poisoning in ID:** Caller writes `regions/bad$id!with/spaces` -> DENY (`isValidId` rejects).
8. **DD-08 Client-Spoofed Timestamp:** Caller sends `createdAt: Timestamp(2020-01-01)` instead of `serverTimestamp()` -> DENY (`createdAt == request.time`).
9. **DD-09 Immutable Field Mutation:** Admin updates `regions/{id}` attempting to change `createdByUid` or `electionPeriodId` -> DENY (`affectedKeys().hasOnly` rejects).
10. **DD-10 Cross-User PII Read & Invite Enumeration:** User A (`SAKSI TPS`) calls `get` on `election_users/{userB}` or `list` on `election_invites` -> DENY.
11. **DD-11 Unauthorized Role & Cross-Scope Write:** `SAKSI TPS` or `PIMPINAN HANYA-BACA` attempts to create/delete `tps/{id}`, or `ADMIN KECAMATAN` (`360318`) attempts to create `tps/{id}` in another kecamatan (`360319`) -> DENY.
12. **DD-12 Audit Log Tampering & TPS Total Mismatch:** Admin attempts `update` or `delete` on `election_audit_logs/{id}` -> DENY; admin submits `tps` with `dpt: 100, dptb: 5, dpk: 2, totalPemilih: 999` -> DENY.
