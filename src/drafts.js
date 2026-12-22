// Lưu tạm các thay đổi chưa push (tạo thư mục, tạo file, sửa code, upload nhị phân, xoá .gitkeep) trong IndexedDB.
// Mỗi bản ghi khoá theo `${repo}::${branch}::${path}` để giữ riêng theo từng dự án và nhánh.
// Khi không còn bản nháp nào (sau khi Push hoặc Huỷ), tự động đóng và xoá hẳn database để giải phóng hoàn toàn bộ nhớ trình duyệt.

const DB_NAME = 'hino-git-drafts';
const DB_VER = 1;
const STORE = 'drafts';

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
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}

const scopeOf = (repo, branch) => `${repo}::${branch}`;
const idOf = (repo, branch, path) => `${repo}::${branch}::${path}`;

// Nếu store đã hoàn toàn trống, đóng kết nối và xoá hẳn DB khỏi trình duyệt để không đọng dung lượng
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

// Lấy toàn bộ bản nháp của một (repo, branch) dưới dạng Map<path, { path, op, content?, blobSha?, isBase64?, updatedAt }>
export async function loadDrafts(repo, branch) {
  if (!(await hasDatabase())) return new Map();
  const db = await openDB();
  const scope = scopeOf(repo, branch);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const idx = tx.objectStore(STORE).index('scope');
    const req = idx.getAll(scope);
    req.onsuccess = () => {
      const map = new Map();
      for (const rec of req.result || []) {
        map.set(rec.path, {
          path: rec.path,
          op: rec.op,
          content: rec.content ?? '',
          blobSha: rec.blobSha || '',
          isBase64: !!rec.isBase64,
          updatedAt: rec.updatedAt || 0,
        });
      }
      resolve(map);
    };
    req.onerror = () => reject(req.error);
  });
}

// Lưu hoặc cập nhật một thay đổi ('upsert' | 'delete'); hỗ trợ blobSha (di chuyển file) và isBase64 (upload file nhị phân)
export async function putDraft(repo, branch, path, op, content = '', blobSha = '', isBase64 = false) {
  const db = await openDB();
  const rec = { id: idOf(repo, branch, path), scope: scopeOf(repo, branch), repo, branch, path, op, content, blobSha, isBase64: !!isBase64, updatedAt: Date.now() };
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(rec);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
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
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const req = store.index('scope').getAllKeys(scope);
    req.onsuccess = () => {
      for (const k of req.result || []) store.delete(k);
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  await destroyIfEmpty();
}
