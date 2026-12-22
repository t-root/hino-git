// Cơ chế file ảo (.gitkeep) cho thư mục trống trên Git:
// - Git không theo dõi thư mục rỗng => khi tạo thư mục trống, tự tạo <dir>/.gitkeep để push hợp lệ.
// - Khi sau này có file (hoặc thư mục con) được thêm vào bên trong, tự động xoá .gitkeep ở các thư mục cha.
// - Giao diện HINO ẩn hoàn toàn file .gitkeep nhưng vẫn hiển thị thư mục trống.

export const KEEP_FILE = '.gitkeep';

export const isKeepFile = (path) => {
  const p = String(path || '');
  return p === KEEP_FILE || p.endsWith('/' + KEEP_FILE);
};

export const encPath = (path) => String(path || '').split('/').map(encodeURIComponent).join('/');

// Chuẩn hoá đường dẫn tương đối trong repo; trả về '' nếu không hợp lệ
export function normalizeRepoPath(raw) {
  const clean = String(raw || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/');
  if (!clean) return '';
  const parts = clean.split('/');
  if (parts.some((s) => !s || s === '.' || s === '..')) return '';
  return parts.join('/');
}

// Danh sách đường dẫn .gitkeep ở các thư mục cha của `path` (từ gần nhất ra ngoài cùng).
// Với file "a/b/c.js" -> ["a/b/.gitkeep", "a/.gitkeep"].
// Với thư mục "a/b" -> ["a/.gitkeep"] (chỉ thư mục cha nghiêm ngặt, không lấy chính "a/b/.gitkeep").
export function ancestorKeepPaths(path) {
  const parts = normalizeRepoPath(path).split('/').filter(Boolean);
  const out = [];
  for (let i = parts.length - 1; i >= 1; i--) {
    out.push(parts.slice(0, i).join('/') + '/' + KEEP_FILE);
  }
  return out;
}

// Xoá tuần tự các file .gitkeep ở thư mục cha (nếu tồn tại) trên nhánh `branch`.
// `knownShas` (tuỳ chọn): object { [path]: sha } từ cây file hiện tại để tránh gọi API thừa.
export async function cleanupAncestorGitkeeps(gh, repoPath, branch, targetPath, { knownShas = null } = {}) {
  const candidates = ancestorKeepPaths(targetPath);
  const removed = [];
  for (const keepPath of candidates) {
    let sha = knownShas ? knownShas[keepPath] : undefined;
    if (knownShas && !sha) continue; // biết chắc không có trên cây hiện tại
    if (!sha) {
      try {
        const meta = await gh(`${repoPath}/contents/${encPath(keepPath)}?ref=${encodeURIComponent(branch)}`);
        if (meta && !Array.isArray(meta) && meta.sha) sha = meta.sha;
      } catch {
        continue; // không tồn tại
      }
    }
    if (!sha) continue;
    try {
      const dir = keepPath.slice(0, -(KEEP_FILE.length + 1));
      await gh(`${repoPath}/contents/${encPath(keepPath)}`, {
        method: 'DELETE',
        body: JSON.stringify({
          message: `Remove ${KEEP_FILE} in ${dir}`,
          sha,
          branch,
        }),
      });
      if (knownShas) delete knownShas[keepPath];
      removed.push(keepPath);
    } catch {
      // bỏ qua nếu đã bị xoá trước đó hoặc xung đột nhẹ
    }
  }
  return removed;
}
