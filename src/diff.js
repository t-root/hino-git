// Diff dòng (LCS), tô màu cú pháp gọn nhẹ cho editor, và gọi AI tự sinh commit message từ danh sách thay đổi.
import { getProviderInfo, getModel } from './aiconfig.js';
import { getAiKey, syncKeysFromGitWithPassword, isVaultSyncNeeded } from './vault.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Line Diff (LCS với giới hạn an toàn cho file lớn) ----------
export function diffLines(oldStr, newStr) {
  const a = oldStr === '' ? [] : String(oldStr ?? '').split('\n');
  const b = newStr === '' ? [] : String(newStr ?? '').split('\n');
  if (a.length * b.length > 160000) {
    // File quá lớn: hiển thị tóm tắt thêm/xoá đơn giản để tránh lag trình duyệt
    return [
      ...a.slice(0, 80).map((t, i) => ({ type: 'del', text: t, oldLn: i + 1, newLn: '' })),
      ...(a.length > 80 ? [{ type: 'info', text: `... (${a.length - 80} more old lines)` }] : []),
      ...b.slice(0, 80).map((t, i) => ({ type: 'add', text: t, oldLn: '', newLn: i + 1 })),
      ...(b.length > 80 ? [{ type: 'info', text: `... (${b.length - 80} more new lines)` }] : []),
    ];
  }
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ type: 'eq', text: a[i], oldLn: i + 1, newLn: j + 1 }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ type: 'del', text: a[i], oldLn: i + 1, newLn: '' }); i++; }
    else { out.push({ type: 'add', text: b[j], oldLn: '', newLn: j + 1 }); j++; }
  }
  while (i < n) { out.push({ type: 'del', text: a[i], oldLn: i + 1, newLn: '' }); i++; }
  while (j < m) { out.push({ type: 'add', text: b[j], oldLn: '', newLn: j + 1 }); j++; }
  return out;
}

export function renderDiffHtml(rows) {
  if (!rows.length) return '<div class="muted" style="padding:8px">No line differences.</div>';
  return rows.map((r) => {
    if (r.type === 'info') return `<div class="df-row info">${esc(r.text)}</div>`;
    const sig = r.type === 'add' ? '+' : r.type === 'del' ? '-' : ' ';
    return `<div class="df-row ${r.type}"><span class="df-ln">${r.oldLn}</span><span class="df-ln">${r.newLn}</span><span class="df-sig">${sig}</span><span class="df-tx">${esc(r.text)}</span></div>`;
  }).join('');
}

// ---------- Lightweight Syntax Highlighting (cho lớp nền <pre class="hl"> sau textarea) ----------
const KW_JS = /\b(async|await|break|case|catch|class|const|continue|default|delete|do|else|export|extends|false|finally|for|from|function|if|import|in|instanceof|let|new|null|of|return|static|super|switch|this|throw|true|try|typeof|undefined|var|void|while|yield|interface|type|enum|implements|readonly)\b/g;
const KW_PY = /\b(and|as|assert|async|await|break|class|continue|def|del|elif|else|except|False|finally|for|from|global|if|import|in|is|lambda|None|nonlocal|not|or|pass|raise|return|True|try|while|with|yield)\b/g;
const KW_C = /\b(auto|bool|break|case|char|class|const|continue|default|do|double|else|enum|extern|false|float|for|if|include|inline|int|long|namespace|new|nullptr|private|public|return|short|signed|sizeof|static|struct|switch|template|this|true|typedef|typename|unsigned|using|virtual|void|while)\b/g;

export function highlightCode(text, path = '') {
  const s = String(text ?? '');
  if (s.length > 80000) return esc(s) + '\n'; // file quá lớn: bỏ tô màu để giữ mượt 60fps
  const ext = path.split('.').pop().toLowerCase();
  const isPy = ext === 'py';
  const isC = ['c', 'h', 'cpp', 'hpp', 'cc', 'ino', 'java', 'cs', 'go', 'rs'].includes(ext);
  const isCss = ext === 'css' || ext === 'scss';
  const isHtml = ext === 'html' || ext === 'htm' || ext === 'xml' || ext === 'svg';
  const isJson = ext === 'json';

  if (isHtml) {
    return esc(s)
      .replace(/(&lt;!--[\s\S]*?--&gt;)/g, '<i class="hl-cm">$1</i>')
      .replace(/(&lt;\/?[a-zA-Z0-9:-]+)([\s\S]*?)(\/?&gt;)/g, (_, a, b, c) =>
        `<i class="hl-kw">${a}</i>${b.replace(/([a-zA-Z0-9:-]+)(=)(&quot;[^&]*?&quot;|&#39;[^&]*?&#39;)/g, '<i class="hl-at">$1</i>$2<i class="hl-st">$3</i>')}<i class="hl-kw">${c}</i>`) + '\n';
  }
  if (isCss) {
    return esc(s)
      .replace(/(\/\*[\s\S]*?\*\/)/g, '<i class="hl-cm">$1</i>')
      .replace(/(#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|em|rem|vh|vw|%|s|ms|deg)?\b)/g, '<i class="hl-nu">$1</i>')
      .replace(/([a-z-]+)(\s*:)/g, '<i class="hl-at">$1</i>$2') + '\n';
  }

  // Tokenize comments & strings first so keywords inside them are never broken
  const tokRe = isPy
    ? /(#[^\n]*|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')/g
    : /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')/g;
  const kwRe = isPy ? KW_PY : isC ? KW_C : isJson ? /\b(true|false|null)\b/g : KW_JS;

  let out = '', last = 0;
  for (const m of s.matchAll(tokRe)) {
    const idx = m.index;
    if (idx > last) {
      out += esc(s.slice(last, idx))
        .replace(kwRe, '<i class="hl-kw">$1</i>')
        .replace(/\b(\d+(?:\.\d+)?)\b/g, '<i class="hl-nu">$1</i>');
    }
    const raw = m[0];
    const isComment = raw.startsWith('//') || raw.startsWith('/*') || (isPy && raw.startsWith('#'));
    out += `<i class="${isComment ? 'hl-cm' : 'hl-st'}">${esc(raw)}</i>`;
    last = idx + raw.length;
  }
  if (last < s.length) {
    out += esc(s.slice(last))
      .replace(kwRe, '<i class="hl-kw">$1</i>')
      .replace(/\b(\d+(?:\.\d+)?)\b/g, '<i class="hl-nu">$1</i>');
  }
  return out + '\n';
}

// ---------- AI Commit Message Generator ----------
export async function generateCommitMessage(items) {
  const prov = getProviderInfo();
  if (!prov) throw new Error('No AI provider configured. Open HINO Menu → AI to add one.');
  if (isVaultSyncNeeded()) {
    try { await syncKeysFromGitWithPassword(); } catch { /* tiếp tục nếu người dùng huỷ */ }
  }
  const key = getAiKey(prov.id);
  const isLocal = prov.apiFormat === 'openai' && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\b/i.test(prov.baseUrl || '');
  if (!key && !isLocal) throw new Error(`No ${prov.name} API key configured. Set one in HINO Menu → AI.`);
  const summary = items.slice(0, 20).map((it) => {
    const head = `[${it.kind.toUpperCase()}] ${it.label}`;
    if (!it.preview) return head;
    return `${head}\n${it.preview.slice(0, 600)}`;
  }).join('\n\n');
  const prompt = `Write ONE concise, clear English git commit message (max 72 chars, imperative mood, no quotes, no markdown, no explanation) summarizing these changes:\n\n${summary}`;
  const model = getModel();
  let text = '';
  const base = String(prov.baseUrl || '').replace(/\/+$/, '');
  if (prov.apiFormat === 'anthropic') {
    const url = /\/messages$/i.test(base) ? base : `${base || 'https://api.anthropic.com/v1'}/messages`;
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: JSON.stringify({ model, max_tokens: 120, messages: [{ role: 'user', content: prompt }] }),
    });
    if (!r.ok) throw new Error(`AI error ${r.status}`);
    const j = await r.json();
    text = (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join(' ');
  } else if (prov.apiFormat === 'gemini') {
    const url = `${base || 'https://generativelanguage.googleapis.com/v1beta'}/models/${encodeURIComponent(model)}:generateContent`;
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 120 } }),
    });
    if (!r.ok) throw new Error(`AI error ${r.status}`);
    const j = await r.json();
    text = (j.candidates?.[0]?.content?.parts || []).filter((p) => p.text && !p.thought).map((p) => p.text).join(' ');
  } else {
    const url = /\/chat\/completions$/i.test(base) ? base : `${base}/chat/completions`;
    const headers = { 'content-type': 'application/json' };
    if (key) headers.Authorization = `Bearer ${key}`;
    const r = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model, max_tokens: 120, messages: [{ role: 'user', content: prompt }] }),
    });
    if (!r.ok) throw new Error(`AI error ${r.status}`);
    const j = await r.json();
    text = j.choices?.[0]?.message?.content || '';
  }
  const clean = text.trim().split('\n')[0].replace(/^["'`]+|["'`]+$/g, '').trim();
  if (!clean) throw new Error('AI returned empty message');
  return clean.slice(0, 100);
}
