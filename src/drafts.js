// Mô phỏng repo local trên trình duyệt bằng IndexedDB (tương tự working tree + index của Git):
// - Tính đúng Git Blob SHA-1 ("blob <len>\0<bytes>") để so sánh chính xác 100% với SHA blob trên GitHub.
// - Lưu thay đổi working tree theo khoá `${repo}::${branch}::${path}` và metadata HEAD đã sync theo `${repo}::${branch}`.
// - Khi không còn thay đổi chưa push nào, tự động dọn sạch DB để giải phóng bộ nhớ trình duyệt.

const DB_NAME = 'hino-git-drafts';
const DB_VER = 2;
const STORE = 'drafts';
const HEADS = 'heads';

// ---------- Git Blob SHA-1 (khớp 100% với `git hash-object` và GitHub Trees API) ----------
function sha1Fallback(bytes) {
  const len = bytes.length;
  const bitLen = len * 8;
  const total = (((len + 9 + 63) >> 6) << 6);
  const buf = new Uint8Array(total);
  buf.set(bytes);
  buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(total - 8, Math.floor(bitLen / 0x100000000), false);
  dv.setUint32(total - 4, bitLen >>> 0, false);

  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
  const w = new Int32Array(80);
  const rotl = (n, s) => (n << s) | (n >>> (32 - s));
  for (let i = 0; i < total; i += 64) {
    for (let j = 0; j < 16; j++) w[j] = dv.getInt32(i + j * 4, false);
    for (let j = 16; j < 80; j++) w[j] = rotl(w[j - 3] ^ w[j - 8] ^ w[j - 14] ^ w[j - 16], 1);
    let a = h0, b = h1, c = h2, d = h3, e = h4;
    for (let j = 0; j < 80; j++) {
      let f, k;
      if (j < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
      else if (j < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
      else if (j < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
      else { f = b ^ c ^ d; k = 0xca62c1d6; }
      const temp = (rotl(a, 5) + f + e + k + w[j]) | 0;
      e = d; d = c; c = rotl(b, 30); b = a; a = temp;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0;
  }
  return [h0, h1, h2, h3, h4].map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

export async function gitBlobSha(content = '', isBase64 = false) {
  let payload;
  if (isBase64) {
    const raw = atob(String(content || '').replace(/\s/g, ''));
    payload = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) payload[i] = raw.charCodeAt(i);
  } else {
    payload = new TextEncoder().encode(String(content ?? ''));
  }
  const header = new TextEncoder().encode(`blob ${payload.length}\0`);
  const full = new Uint8Array(header.length + payload.length);
  full.set(header, 0);
  full.set(payload, header.length);
  if (globalThis.crypto?.subtle) {
    try {
      const digest = await crypto.subtle.digest('SHA-1', full);
      return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch { /* fallback pure JS */ }
  }
  return sha1Fallback(full);
}

let dbPromise = null;
function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const s = db.createObjectStore(STORE, { keyPath: 'id' });
        s.createIndex('scope', 'scope', { unique: false });
      }
      if (!db.objectStoreNames.contains(HEADS)) {
        db.createObjectStore(HEADS, { keyPath: 'scope' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}

const scopeOf = (repo, branch) => `${repo}::${branch}`;
const idOf = (repo, branch, path) => `${repo}::${branch}::${path}`;

// Nếu store thay đổi đã hoàn toàn trống, đóng kết nối và xoá hẳn DB khỏi trình duyệt để không đọng dung lượng
async function destroyIfEmpty() {
  if (!dbPromise) return;
  let db;
  try { db = await dbPromise; } catch { return; }
  const count = await new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).count();
      req.onsuccess = () => resolve(req.result || 0);
      req.onerror = () => resolve(1);
    } catch { resolve(1); }
  });
  if (count > 0) return;
  db.close();
  dbPromise = null;
  await new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}

// Kiểm tra nhanh xem DB có tồn tại chưa (tránh tạo DB rỗng khi mở dự án chưa có thay đổi)
async function hasDatabase() {
  if (dbPromise) return true;
  if (typeof indexedDB.databases === 'function') {
    try {
      const list = await indexedDB.databases();
      return list.some((d) => d.name === DB_NAME);
    } catch { /* fallback mở bình thường */ }
  }
  return true;
}

// Lưu mốc HEAD commit mà bản local đang bám theo (chỉ ghi khi DB đã mở có thay đổi)
export async function saveLocalHead(repo, branch, headSha) {
  if (!headSha || !(await hasDatabase())) return;
  let db;
  try { db = await openDB(); } catch { return; }
  if (!db.objectStoreNames.contains(HEADS)) return;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(HEADS, 'readwrite');
      tx.objectStore(HEADS).put({ scope: scopeOf(repo, branch), repo, branch, headSha, syncedAt: Date.now() });
      tx.oncomplete = tx.onerror = () => resolve();
    } catch { resolve(); }
  });
}

export async function loadLocalHead(repo, branch) {
  if (!(await hasDatabase())) return null;
  let db;
  try { db = await openDB(); } catch { return null; }
  if (!db.objectStoreNames.contains(HEADS)) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(HEADS, 'readonly');
      const req = tx.objectStore(HEADS).get(scopeOf(repo, branch));
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

// Trả về Map<repoFullNameLower, count> các repo đang có bản nháp chưa push trong IndexedDB (để hiện chỉ báo ở trang chủ)
export async function getDraftSummaryByRepo() {
  const summary = new Map();
  if (!(await hasDatabase())) return summary;
  let db;
  try { db = await openDB(); } catch { return summary; }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () => {
        for (const rec of req.result || []) {
          const k = String(rec.repo || '').toLowerCase();
          if (!k) continue;
          summary.set(k, (summary.get(k) || 0) + 1);
        }
        resolve(summary);
      };
      req.onerror = () => resolve(summary);
    } catch { resolve(summary); }
  });
}

// Lấy toàn bộ bản nháp của một (repo, branch) dưới dạng Map<path, { path, op, content?, blobSha?, localSha?, baseSha?, isBase64?, updatedAt }>
export async function loadDrafts(repo, branch) {
  if (!(await hasDatabase())) return new Map();
  const db = await openDB();
  const scope = scopeOf(repo, branch);
  const rawList = await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const idx = tx.objectStore(STORE).index('scope');
    const req = idx.getAll(scope);
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
  const map = new Map();
  for (const rec of rawList) {
    let localSha = rec.localSha || '';
    if (rec.op === 'upsert' && !localSha) {
      localSha = rec.blobSha || (await gitBlobSha(rec.content ?? '', !!rec.isBase64));
    }
    map.set(rec.path, {
      path: rec.path,
      op: rec.op,
      content: rec.content ?? '',
      blobSha: rec.blobSha || '',
      localSha,
      baseSha: rec.baseSha || '',
      isBase64: !!rec.isBase64,
      updatedAt: rec.updatedAt || 0,
    });
  }
  return map;
}

// Lưu hoặc cập nhật một thay đổi ('upsert' | 'delete') vào working tree IndexedDB kèm Git blob SHA-1
export async function putDraft(repo, branch, path, op, content = '', blobSha = '', isBase64 = false, baseSha = '') {
  const localSha = op === 'upsert' ? (blobSha || (await gitBlobSha(content, isBase64))) : '';
  const db = await openDB();
  const rec = {
    id: idOf(repo, branch, path),
    scope: scopeOf(repo, branch),
    repo, branch, path, op,
    content, blobSha, localSha, baseSha,
    isBase64: !!isBase64,
    updatedAt: Date.now(),
  };
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(rec);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return rec;
}

// Xoá một bản nháp cụ thể; nếu không còn bản nháp nào thì dọn luôn DB
export async function deleteDraft(repo, branch, path) {
  if (!(await hasDatabase())) return;
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(idOf(repo, branch, path));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  await destroyIfEmpty();
}

// Xoá toàn bộ bản nháp của một (repo, branch) sau khi Push hoặc Huỷ; nếu DB trống thì xoá hẳn DB khỏi trình duyệt
export async function clearDrafts(repo, branch) {
  if (!(await hasDatabase())) return;
  const db = await openDB();
  const scope = scopeOf(repo, branch);
  await new Promise((resolve, reject) => {
    const tx = db.transaction(db.objectStoreNames.contains(HEADS) ? [STORE, HEADS] : [STORE], 'readwrite');
    const store = tx.objectStore(STORE);
    const req = store.index('scope').getAllKeys(scope);
    req.onsuccess = () => {
      for (const k of req.result || []) store.delete(k);
    };
    if (db.objectStoreNames.contains(HEADS)) tx.objectStore(HEADS).delete(scope);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  await destroyIfEmpty();
}
