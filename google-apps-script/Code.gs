/**
 * ============================================================================
 * SIMO PSI – DPC KECAMATAN CIKUPA KABUPATEN TANGERANG
 * Backend REST API Google Apps Script (Standalone / Container-Bound)
 * ============================================================================
 *
 * Cara pemasangan ringkas:
 * 1. Buka Google Sheets database Anda -> Extensions -> Apps Script.
 * 2. Tempel seluruh kode ini ke file Code.gs.
 * 3. Jalankan fungsi `configureSpreadsheetId()` sekali (isi Script Property SPREADSHEET_ID).
 * 4. Jalankan fungsi `setupInitialSuperAdmin()` sekali untuk membuat Super Admin pertama
 *    (menggunakan password dari Script Property INITIAL_ADMIN_PASSWORD, JANGAN hardcode di kode).
 * 5. Klik Deploy -> New deployment -> Web app:
 *    - Execute as: Me
 *    - Who has access: Anyone (autentikasi & RBAC tetap divalidasi ketat di setiap request)
 * 6. Simpan URL Web App di environment server `APPS_SCRIPT_URL` (jangan bagikan spreadsheet publik).
 */

var CONFIG = {
  HASH_ITERATIONS: 20000,
  SESSION_TTL_SECONDS: 28800, // 8 jam
  MAX_LOGIN_ATTEMPTS: 5,
  LOCKOUT_SECONDS: 900, // 15 menit
  LOCK_TIMEOUT_MS: 20000,
  VILLAGE_SHEETS: [
    'BITUNG JAYA', 'BOJONG', 'BUDI MULYA', 'BUNDER', 'CIBADAK', 'CIKUPA', 'DUKUH',
    'PASIR GADUNG', 'PASIR JAYA', 'SUKADAMAI', 'SUKAMULYA', 'SUKANAGARA', 'TALAGA', 'TALAGASARI'
  ],
  VILLAGE_CODES: {
    'BITUNG JAYA': 'BTJ', 'BOJONG': 'BJG', 'BUDI MULYA': 'BDM', 'BUNDER': 'BDR',
    'CIBADAK': 'CBD', 'CIKUPA': 'CKP', 'DUKUH': 'DKH', 'PASIR GADUNG': 'PGD',
    'PASIR JAYA': 'PJY', 'SUKADAMAI': 'SKD', 'SUKAMULYA': 'SKM', 'SUKANAGARA': 'SKN',
    'TALAGA': 'TLG', 'TALAGASARI': 'TLS'
  }
};

function getSpreadsheet_() {
  var props = PropertiesService.getScriptProperties();
  var sid = props.getProperty('SPREADSHEET_ID');
  if (sid) return SpreadsheetApp.openById(sid);
  return SpreadsheetApp.getActiveSpreadsheet();
}

function configureSpreadsheetId(spreadsheetId) {
  if (!spreadsheetId) throw new Error('Masukkan Spreadsheet ID.');
  PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', String(spreadsheetId).trim());
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function bytesToHex_(bytes) {
  return bytes.map(function (b) {
    var v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? '0' + v : v;
  }).join('');
}

function randomHex_(len) {
  var raw = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  return raw.slice(0, len || 32);
}

// Kompatibel dengan verifikasi server Node.js (format: gas_sha256$<salt>$<iterations>$<hex>)
function hashPasswordGas_(password) {
  var salt = randomHex_(32);
  var iter = CONFIG.HASH_ITERATIONS;
  var digest = salt + ':' + password;
  for (var i = 0; i < iter; i++) {
    digest = bytesToHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, digest));
  }
  return 'gas_sha256$' + salt + '$' + iter + '$' + digest;
}

function verifyPasswordGas_(password, stored) {
  var parts = String(stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'gas_sha256') return false;
  var salt = parts[1];
  var iter = Number(parts[2]);
  var expected = parts[3];
  if (!salt || !iter || !expected) return false;
  var digest = salt + ':' + password;
  for (var i = 0; i < iter; i++) {
    digest = bytesToHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, digest));
  }
  if (digest.length !== expected.length) return false;
  var diff = 0;
  for (var j = 0; j < digest.length; j++) {
    diff |= digest.charCodeAt(j) ^ expected.charCodeAt(j);
  }
  return diff === 0;
}

function maskNik_(nik) {
  var clean = String(nik || '').replace(/\s+/g, '');
  if (!clean) return '';
  if (clean.length <= 6) return '******';
  return clean.slice(0, 6) + '******' + clean.slice(-4);
}

function nowStamp_() {
  return Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd HH:mm:ss');
}

function sanitizeCell_(val) {
  var s = String(val === null || val === undefined ? '' : val).trim();
  if (/^[=+\-@\t\r]/.test(s)) return "'" + s;
  return s;
}

function getOrCreateSheet_(name, headers) {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    if (headers && headers.length) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.setFrozenRows(1);
    }
  }
  return sheet;
}

function readTable_(name) {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(name);
  if (!sheet || sheet.getLastRow() < 1) return { sheet: sheet, headers: [], rows: [] };
  var data = sheet.getDataRange().getDisplayValues();
  var headerRowIdx = 0;
  for (var i = 0; i < Math.min(15, data.length); i++) {
    var joined = data[i].join('|').toUpperCase();
    if (joined.indexOf('NAMA LENGKAP') >= 0 || joined.indexOf('USERNAME') >= 0 || joined.indexOf('ID_JABATAN') >= 0 || joined.indexOf('ID RAPAT') >= 0 || joined.indexOf('TIMESTAMP') >= 0) {
      headerRowIdx = i;
      break;
    }
  }
  var headers = data[headerRowIdx].map(function (h) { return String(h).trim(); });
  var rows = [];
  for (var r = headerRowIdx + 1; r < data.length; r++) {
    var hasVal = data[r].some(function (c, idx) {
      return headers[idx].toUpperCase() !== 'NO' && String(c).trim() !== '';
    });
    if (!hasVal) continue;
    var obj = { _row: r + 1 };
    for (var c = 0; c < headers.length; c++) {
      obj[headers[c]] = data[r][c];
    }
    rows.push(obj);
  }
  return { sheet: sheet, headerRow: headerRowIdx + 1, headers: headers, rows: rows };
}

function appendLog_(username, aksi, sumber, keterangan) {
  var sheet = getOrCreateSheet_('LOG_AKTIVITAS', ['Timestamp', 'User', 'Aksi', 'Sumber', 'Keterangan']);
  sheet.appendRow([nowStamp_(), sanitizeCell_(username), sanitizeCell_(aksi), sanitizeCell_(sumber), sanitizeCell_(keterangan)]);
}

function setupInitialSuperAdmin() {
  var props = PropertiesService.getScriptProperties();
  var username = props.getProperty('INITIAL_ADMIN_USERNAME');
  var password = props.getProperty('INITIAL_ADMIN_PASSWORD');
  if (!username || !password || password.length < 8) {
    throw new Error('Atur Script Properties INITIAL_ADMIN_USERNAME dan INITIAL_ADMIN_PASSWORD (min 8 karakter) terlebih dahulu.');
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(CONFIG.LOCK_TIMEOUT_MS);
  try {
    var sheet = getOrCreateSheet_('USERS', [
      'ID User', 'Nama Lengkap', 'Username', 'Password Hash', 'Role',
      'Tingkat Akses', 'Wilayah Akses', 'Status Akun', 'Terakhir Login', 'Dibuat Pada'
    ]);
    var tbl = readTable_('USERS');
    if (tbl.rows.length > 0) throw new Error('Sheet USERS sudah memiliki pengguna.');
    var now = nowStamp_();
    sheet.appendRow(['USR-0001', 'Super Administrator', username, hashPasswordGas_(password), 'SUPER ADMIN', 'DPC', 'SEMUA', 'Aktif', '', now]);
    props.deleteProperty('INITIAL_ADMIN_PASSWORD');
    appendLog_(username, 'BOOTSTRAP_ADMIN', 'USERS', 'Super Admin awal dibuat melalui Apps Script.');
  } finally {
    lock.releaseLock();
  }
}

function getSession_(token) {
  if (!token) return null;
  var raw = CacheService.getScriptCache().get('sess:' + token);
  if (!raw) return null;
  CacheService.getScriptCache().put('sess:' + token, raw, CONFIG.SESSION_TTL_SECONDS);
  return JSON.parse(raw);
}

function canViewFullNik_(user) {
  return user.role === 'SUPER ADMIN' || user.role === 'ADMIN DPC';
}

function canAccessDesa_(user, desa) {
  if (user.role === 'SUPER ADMIN' || user.role === 'ADMIN DPC' || user.wilayahAkses === 'SEMUA') return true;
  return String(desa || '').trim().toUpperCase() === String(user.wilayahAkses || '').trim().toUpperCase();
}

function handleLogin_(payload) {
  var username = String(payload.username || '').trim();
  var password = String(payload.password || '');
  var cache = CacheService.getScriptCache();
  var lockKey = 'lock:' + username.toLowerCase();
  var attempts = Number(cache.get(lockKey) || '0');
  if (attempts >= CONFIG.MAX_LOGIN_ATTEMPTS) {
    return { error: 'Akun dikunci sementara selama 15 menit karena gagal login berulang.', status: 429 };
  }
  var tbl = readTable_('USERS');
  var found = null;
  for (var i = 0; i < tbl.rows.length; i++) {
    if (String(tbl.rows[i]['Username'] || '').toLowerCase() === username.toLowerCase()) {
      found = tbl.rows[i];
      break;
    }
  }
  if (!found || !verifyPasswordGas_(password, found['Password Hash'])) {
    cache.put(lockKey, String(attempts + 1), CONFIG.LOCKOUT_SECONDS);
    appendLog_(username, 'LOGIN_GAGAL', 'AUTH', 'Kredensial tidak cocok.');
    return { error: 'Username atau kata sandi salah.', status: 401 };
  }
  if (String(found['Status Akun'] || '').toLowerCase() !== 'aktif') {
    return { error: 'Akun dinonaktifkan.', status: 403 };
  }
  cache.remove(lockKey);
  var user = {
    idUser: found['ID User'],
    namaLengkap: found['Nama Lengkap'],
    username: found['Username'],
    role: found['Role'],
    wilayahAkses: found['Wilayah Akses'] || 'SEMUA'
  };
  var token = randomHex_(48);
  cache.put('sess:' + token, JSON.stringify(user), CONFIG.SESSION_TTL_SECONDS);
  var lastLoginCol = tbl.headers.indexOf('Terakhir Login') + 1;
  if (lastLoginCol > 0) tbl.sheet.getRange(found._row, lastLoginCol).setValue(nowStamp_());
  appendLog_(user.username, 'LOGIN', 'AUTH', 'Login berhasil via Apps Script API.');
  return { sessionToken: token, user: user };
}

function handleListAnggota_(user, params) {
  var tbl = readTable_('ANGGOTA');
  var fullNik = canViewFullNik_(user);
  var q = String(params.q || '').toLowerCase();
  var items = tbl.rows.filter(function (r) {
    if (!canAccessDesa_(user, r['Desa / Kelurahan'])) return false;
    if (String(r['Status Keanggotaan'] || '') === 'Arsip' && params.includeArchive !== '1') return false;
    if (!q) return true;
    return [r['ID Anggota'], r['Nama Lengkap'], fullNik ? r['NIK'] : '', r['No. Telepon / WA'], r['Desa / Kelurahan'], r['Jabatan']]
      .some(function (v) { return String(v || '').toLowerCase().indexOf(q) >= 0; });
  }).map(function (r) {
    var copy = Object.assign({}, r);
    if (!fullNik && copy['NIK']) copy['NIK'] = maskNik_(copy['NIK']);
    return copy;
  });
  return { items: items, total: items.length };
}

function handleCreateAnggota_(user, payload) {
  if (user.role === 'VIEWER') return { error: 'Viewer tidak dapat menambah data.', status: 403 };
  var desa = String(payload.desaKelurahan || '').trim().toUpperCase();
  if (!canAccessDesa_(user, desa)) return { error: 'Di luar wilayah akses Anda.', status: 403 };
  var nik = String(payload.nik || '').replace(/\D/g, '');
  if (nik && nik.length !== 16) return { error: 'NIK harus 16 digit.', status: 400 };

  var lock = LockService.getScriptLock();
  lock.waitLock(CONFIG.LOCK_TIMEOUT_MS);
  try {
    var sheet = getOrCreateSheet_('ANGGOTA', [
      'ID Anggota', 'Nama Lengkap', 'NIK', 'Jenis Kelamin', 'Tempat Lahir', 'Tanggal Lahir', 'Umur',
      'Alamat Lengkap', 'RT / RW', 'Desa / Kelurahan', 'No. Telepon / WA', 'Email', 'Jabatan',
      'Tanggal Bergabung', 'Status Keanggotaan', 'Keterangan'
    ]);
    var tbl = readTable_('ANGGOTA');
    if (nik && tbl.rows.some(function (r) { return String(r['NIK']).replace(/\D/g, '') === nik && r['Status Keanggotaan'] !== 'Arsip'; })) {
      return { error: 'NIK sudah terdaftar.', status: 409 };
    }
    var manualId = String(payload.idAnggota || '').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 50);
    if (manualId && (/^[=+\-@\t\r]/.test(manualId) || /[?#%\\]/.test(manualId))) {
      return { error: 'Format ID Anggota tidak valid.', status: 400 };
    }
    if (manualId && tbl.rows.some(function (r) { return String(r['ID Anggota'] || r['ID ANGGOTA'] || '').trim().toUpperCase() === manualId; })) {
      return { error: 'ID Anggota sudah terdaftar.', status: 409 };
    }
    var kode = CONFIG.VILLAGE_CODES[desa] || desa.slice(0, 3) || 'CKP';
    var id = manualId || ('PSI-CKP-' + kode + '-' + Utilities.formatString('%04d', tbl.rows.length + 1));
    var row = [
      id, sanitizeCell_(payload.namaLengkap), "'" + nik, sanitizeCell_(payload.jenisKelamin),
      sanitizeCell_(payload.tempatLahir), sanitizeCell_(payload.tanggalLahir), '',
      sanitizeCell_(payload.alamatLengkap), sanitizeCell_(payload.rtRw), desa,
      "'" + sanitizeCell_(payload.noTelepon), sanitizeCell_(payload.email), sanitizeCell_(payload.jabatan),
      sanitizeCell_(payload.tanggalBergabung || nowStamp_().slice(0, 10)),
      sanitizeCell_(payload.statusKeanggotaan || 'Belum Verifikasi'), sanitizeCell_(payload.keterangan)
    ];
    sheet.appendRow(row);
    appendLog_(user.username, 'TAMBAH', 'ANGGOTA', 'Menambah anggota ' + id + ' - ' + payload.namaLengkap);
    return { ok: true, idAnggota: id };
  } finally {
    lock.releaseLock();
  }
}

function createBackupSnapshot_() {
  var ss = getSpreadsheet_();
  var sheets = ss.getSheets();
  var out = {};
  var total = 0;
  sheets.forEach(function (s) {
    var vals = s.getDataRange().getDisplayValues();
    out[s.getName()] = vals;
    total += Math.max(0, vals.length - 1);
  });
  var logSheet = getOrCreateSheet_('BACKUP_LOG', [
    'ID Backup', 'Timestamp', 'Dibuat Oleh', 'Jumlah Sheet', 'Total Record', 'Tipe', 'Catatan', 'Status'
  ]);
  var id = 'BKP-' + randomHex_(8).toUpperCase();
  logSheet.appendRow([id, nowStamp_(), 'APPS_SCRIPT', sheets.length, total, 'JSON_FULL', 'Snapshot via Apps Script', 'Berhasil']);
  return { idBackup: id, sheetCount: sheets.length, totalRecord: total, sheets: out };
}

function doGet(e) {
  try {
    var action = String((e && e.parameter && e.parameter.action) || 'health');
    if (action === 'health') return jsonResponse_({ ok: true, service: 'SIMO PSI DPC Cikupa API' });
    var user = getSession_(e.parameter.token);
    if (!user) return jsonResponse_({ error: 'Unauthorized', status: 401 });
    if (action === 'anggota') return jsonResponse_(handleListAnggota_(user, e.parameter));
    if (action === 'backup' && user.role === 'SUPER ADMIN') return jsonResponse_(createBackupSnapshot_());
    return jsonResponse_({ error: 'Aksi tidak ditemukan atau tidak diizinkan.', status: 404 });
  } catch (err) {
    return jsonResponse_({ error: err.message, status: 500 });
  }
}

function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var action = String(body.action || '');
    if (action === 'login') return jsonResponse_(handleLogin_(body));
    var user = getSession_(body.token);
    if (!user) return jsonResponse_({ error: 'Unauthorized', status: 401 });
    if (action === 'logout') {
      CacheService.getScriptCache().remove('sess:' + body.token);
      appendLog_(user.username, 'LOGOUT', 'AUTH', 'Logout via Apps Script.');
      return jsonResponse_({ ok: true });
    }
    if (action === 'anggota.create') return jsonResponse_(handleCreateAnggota_(user, body.payload || {}));
    return jsonResponse_({ error: 'Aksi tidak ditemukan.', status: 404 });
  } catch (err) {
    return jsonResponse_({ error: err.message, status: 500 });
  }
}
