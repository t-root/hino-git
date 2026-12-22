import { defineConfig } from 'vite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Trên GitHub Actions: phục vụ tại /<tên-repo>/ (GitHub Pages). Local/dev: gốc /
const repo = process.env.GITHUB_REPOSITORY?.split('/')[1];
// TẠM (chỉ dev): nhận nhật ký cử chỉ chạm từ trình duyệt để phân tích ngưỡng; ghi ra thư mục tạm của hệ điều hành
const touchLog = () => ({
  name: 'touch-log',
  configureServer(server) {
    const file = path.join(os.tmpdir(), 'hino-git-touchlog.jsonl');
    server.middlewares.use('/__tl', (req, res) => {
      let b = '';
      req.on('data', (c) => { b += c; });
      req.on('end', () => { try { fs.appendFileSync(file, b + '\n'); } catch { /* bỏ qua */ } res.end('ok'); });
    });
  },
});
export default defineConfig({ base: repo ? `/${repo}/` : '/', plugins: [touchLog()] });
