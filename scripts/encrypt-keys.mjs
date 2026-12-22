#!/usr/bin/env node
// Mã hoá GitHub token + AI API key bằng mật khẩu -> public/keys.enc.json
// Chạy:  npm run keys
// Trang web sẽ đòi mật khẩu để giải mã thay vì bắt nhập key. Thuật toán: PBKDF2-SHA256 (600.000 vòng) + AES-256-GCM.
// Có thể chạy không tương tác: HG_GITHUB_TOKEN=... HG_AI_KEY=... HG_PASSWORD=... npm run keys
import { webcrypto as crypto } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../public/keys.enc.json');
const ITER = 600000;
const b64 = (buf) => Buffer.from(buf).toString('base64');

// nhập ẩn (không hiện ký tự trên màn hình)
function ask(label, { secret = false } = {}) {
  return new Promise((res) => {
    process.stdout.write(label);
    if (!secret || !process.stdin.isTTY) {
      process.stdin.resume(); process.stdin.setEncoding('utf8');
      process.stdin.once('data', (d) => { process.stdin.pause(); res(String(d).replace(/\r?\n$/, '')); });
      return;
    }
    let s = '';
    process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding('utf8');
    const on = (ch) => {
      for (const c of ch) {
        const code = c.codePointAt(0);
        if (c === '\r' || c === '\n') { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off('data', on); process.stdout.write(` (${s.length} ký tự)\n`); return res(s); }
        if (code === 3) { process.stdout.write('\n'); process.exit(130); }
        if (code === 8 || code === 127) { if (s) { s = s.slice(0, -1); process.stdout.write('\b \b'); } continue; }
        if (code < 32) continue; // bỏ phím điều khiển, nhận mọi ký tự còn lại (kể cả @ # $ ...)
        s += c; process.stdout.write('*'); // hiện * cho mỗi ký tự để biết máy đã nhận
      }
    };
    process.stdin.on('data', on);
  });
}

async function derive(password, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

const github = process.env.HG_GITHUB_TOKEN ?? (await ask('GitHub token (ghp_...): ', { secret: true })).trim();
const gemini = (process.env.HG_GEMINI_KEY ?? process.env.HG_AI_KEY ?? (await ask('Gemini API key (AIza..., Enter để bỏ qua): ', { secret: true }))).trim();
const anthropic = (process.env.HG_ANTHROPIC_KEY ?? (await ask('Anthropic API key (sk-ant-..., Enter để bỏ qua): ', { secret: true }))).trim();
let password = process.env.HG_PASSWORD;
if (!password) {
  password = await ask('Mật khẩu mã hoá: ', { secret: true });
  if ((await ask('Nhập lại mật khẩu: ', { secret: true })) !== password) { console.error('Hai mật khẩu không khớp.'); process.exit(1); }
}
if (!github) { console.error('Thiếu GitHub token.'); process.exit(1); }
if (password.length < 10) { console.error('Mật khẩu phải từ 10 ký tự trở lên (file mã hoá nằm công khai trên web nên ai cũng có thể thử đoán offline).'); process.exit(1); }

const salt = crypto.getRandomValues(new Uint8Array(16));
const iv = crypto.getRandomValues(new Uint8Array(12));
const key = await derive(password, salt);
const aiKeys = {};
if (gemini) aiKeys.gemini = gemini;
if (anthropic) aiKeys.anthropic = anthropic;
const payload = Object.keys(aiKeys).length ? { github, aiKeys } : { github };
const plain = new TextEncoder().encode(JSON.stringify(payload));
const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));

// kiểm tra giải mã lại được trước khi ghi file
const back = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await derive(password, salt), data)));
if (back.github !== github || (gemini && back.aiKeys?.gemini !== gemini) || (anthropic && back.aiKeys?.anthropic !== anthropic)) { console.error('Kiểm tra giải mã thất bại.'); process.exit(1); }

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ v: 1, kdf: 'PBKDF2-SHA256', iter: ITER, salt: b64(salt), iv: b64(iv), data: b64(data) }, null, 2) + '\n');
const saved = ['GitHub token', gemini && 'Gemini key', anthropic && 'Anthropic key'].filter(Boolean).join(' + ');
console.log(`Đã ghi ${OUT} (${saved})\nCommit và push file này; trang web sẽ hỏi mật khẩu rồi tự nạp key.`);
