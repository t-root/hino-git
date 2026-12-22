// Giải mã & mã hoá public/keys.enc.json hoàn toàn trong trình duyệt (WebCrypto: PBKDF2-SHA256 + AES-256-GCM).
// Mật khẩu KHÔNG BAO GIỜ được lưu ở bất kỳ đâu (không localStorage, không sessionStorage, không giữ trong RAM).
import { uiPasswordAction } from './modal.js';

export const VAULT_PATH = 'public/keys.enc.json';
const VAULT_ITER = 600000;
const AI_KEYS_STORE = 'hino-git-ai-keys';
const AI_PROVIDERS_STORE = 'hino-git-ai-providers';
const LEGACY_CUSTOM_AIS_STORE = 'hino-git-custom-ais';
const LEGACY_AI_KEY = 'hino-git-ai-key';
const VAULT_SHA_KEY = 'hino-git-vault-sha';

export const DEFAULT_PROVIDERS = [
  {
    id: 'gemini',
    name: 'Google AI Studio (Gemini)',
    apiFormat: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-3.5-flash-lite',
    models: ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3.5-pro', 'gemini-3-flash', 'gemini-3-pro'],
    keyUrl: 'https://aistudio.google.com/api-keys',
    keyPlaceholder: 'AIza...',
  },
  {
    id: 'anthropic',
    name: 'Anthropic (Claude)',
    apiFormat: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-5-5',
    models: ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'],
    keyUrl: 'https://console.anthropic.com/settings/keys',
    keyPlaceholder: 'sk-ant-...',
  },
];

const b64 = (bytes) => {
  let s = '';
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s);
};
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const utf8ToB64 = (s) => b64(new TextEncoder().encode(s));
const b64ToUtf8 = (s) => new TextDecoder().decode(unb64(String(s || '').replace(/\s+/g, '')));

// Bản cache trong RAM chỉ chứa AI key & danh sách AI đã giải mã, KHÔNG chứa mật khẩu
export const secrets = { keys: {}, ai: '', providers: null };

// Ngữ cảnh repo hino-git của phiên đăng nhập hiện tại
const ctx = {
  gh: null,
  repo: null, // { full_name, default_branch }
  needsSync: false,
  remoteSha: '',
};

export function setVaultContext({ gh, repo }) {
  ctx.gh = gh || null;
  ctx.repo = repo ? { full_name: repo.full_name, default_branch: repo.default_branch || 'main' } : null;
}
export function getVaultRepo() { return ctx.repo; }
export function isVaultSyncNeeded() { return ctx.needsSync; }

export function normalizeBaseUrl(raw) {
  return String(raw || '').trim().replace(/\/+$/, '');
}

export function normalizeProvider(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const baseUrl = normalizeBaseUrl(raw.baseUrl);
  const defaultModel = String(raw.defaultModel || raw.model || '').trim();
  if (!baseUrl || !defaultModel) return null;
  let name = String(raw.name || '').trim();
  if (!name) {
    try { name = new URL(baseUrl).hostname; } catch { name = defaultModel; }
  }
  const apiFormat = raw.apiFormat === 'gemini' || raw.apiFormat === 'anthropic' ? raw.apiFormat : 'openai';
  const id = String(raw.id || '').trim() || `ai-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'custom'}-${Date.now().toString(36).slice(-4)}`;
  const models = Array.from(new Set([defaultModel, ...(Array.isArray(raw.models) ? raw.models : [])].map((m) => String(m || '').trim()).filter(Boolean)));
  const out = { id, name, apiFormat, baseUrl, defaultModel, models };
  if (typeof raw.keyUrl === 'string' && raw.keyUrl.trim()) out.keyUrl = raw.keyUrl.trim();
  if (typeof raw.keyPlaceholder === 'string' && raw.keyPlaceholder.trim()) out.keyPlaceholder = raw.keyPlaceholder.trim();
  return out;
}

function cloneDefaults() {
  return DEFAULT_PROVIDERS.map((p) => ({ ...p, models: [...p.models] }));
}

function readStoredKeys() {
  let map = {};
  try {
    const raw = JSON.parse(localStorage.getItem(AI_KEYS_STORE) || '{}');
    if (raw && typeof raw === 'object') {
      for (const [k, v] of Object.entries(raw)) {
        if (typeof v === 'string' && v.trim()) map[k] = v.trim();
      }
    }
  } catch { /* bỏ qua nếu hỏng */ }
  // Tương thích ngược với key cũ hino-git-ai-key
  const legacy = (localStorage.getItem(LEGACY_AI_KEY) || '').trim();
  if (legacy) {
    const prov = legacy.startsWith('sk-ant-') ? 'anthropic' : 'gemini';
    if (!map[prov]) map[prov] = legacy;
  }
  return map;
}

function readStoredProviders() {
  const rawStr = localStorage.getItem(AI_PROVIDERS_STORE);
  if (rawStr !== null) {
    try {
      const parsed = JSON.parse(rawStr);
      if (Array.isArray(parsed)) return parsed.map(normalizeProvider).filter(Boolean);
    } catch { /* fallback xuống mặc định */ }
  }
  // Di chuyển dữ liệu cũ từ hino-git-custom-ais nếu có
  const list = cloneDefaults();
  try {
    const legacy = JSON.parse(localStorage.getItem(LEGACY_CUSTOM_AIS_STORE) || '[]');
    if (Array.isArray(legacy)) {
      for (const item of legacy) {
        const n = normalizeProvider(item);
        if (n && !list.some((x) => x.id === n.id)) list.push(n);
      }
    }
  } catch { /* bỏ qua */ }
  return list;
}

export function getProviders() {
  if (Array.isArray(secrets.providers)) return secrets.providers;
  const list = readStoredProviders();
  secrets.providers = list;
  return list;
}

// Trích xuất map AI key theo từng nhà cung cấp từ payload giải mã của keys.enc.json
export function extractAiKeys(payload) {
  const out = {};
  if (!payload || typeof payload !== 'object') return out;
  if (payload.aiKeys && typeof payload.aiKeys === 'object') {
    for (const [k, v] of Object.entries(payload.aiKeys)) {
      if (typeof v === 'string' && v.trim()) out[k] = v.trim();
    }
  }
  if (typeof payload.gemini === 'string' && payload.gemini.trim() && !out.gemini) out.gemini = payload.gemini.trim();
  if (typeof payload.anthropic === 'string' && payload.anthropic.trim() && !out.anthropic) out.anthropic = payload.anthropic.trim();
  if (typeof payload.ai === 'string' && payload.ai.trim()) {
    const legacy = payload.ai.trim();
    const prov = legacy.startsWith('sk-ant-') ? 'anthropic' : 'gemini';
    if (!out[prov]) out[prov] = legacy;
  }
  return out;
}

// Trích xuất danh sách AI đồng cấp từ payload (hỗ trợ cả định dạng mới `providers` lẫn định dạng cũ `customProviders`)
export function extractProviders(payload) {
  if (payload && Array.isArray(payload.providers)) {
    return payload.providers.map(normalizeProvider).filter(Boolean);
  }
  const list = cloneDefaults();
  if (payload && Array.isArray(payload.customProviders)) {
    for (const item of payload.customProviders) {
      const n = normalizeProvider(item);
      if (n && !list.some((x) => x.id === n.id)) list.push(n);
    }
  }
  return list;
}

// Áp dụng các AI key + danh sách AI đã giải mã vào RAM + localStorage và ghi nhận sha của vault trên Git
export function applyAiKeys(keysMap, sha = '', providers = null) {
  const clean = {};
  for (const [k, v] of Object.entries(keysMap || {})) {
    if (typeof v === 'string' && v.trim()) clean[k] = v.trim();
  }
  secrets.keys = { ...clean };
  secrets.ai = clean.gemini || clean.anthropic || Object.values(clean)[0] || '';
  if (Object.keys(clean).length) localStorage.setItem(AI_KEYS_STORE, JSON.stringify(clean));
  else localStorage.removeItem(AI_KEYS_STORE);
  localStorage.removeItem(LEGACY_AI_KEY);

  if (Array.isArray(providers)) {
    const norm = providers.map(normalizeProvider).filter(Boolean);
    secrets.providers = norm;
    localStorage.setItem(AI_PROVIDERS_STORE, JSON.stringify(norm));
    localStorage.removeItem(LEGACY_CUSTOM_AIS_STORE);
  }

  if (sha) {
    localStorage.setItem(VAULT_SHA_KEY, sha);
    ctx.remoteSha = sha;
    ctx.needsSync = false;
  }
  window.dispatchEvent(new CustomEvent('hg-keys-updated'));
}

export function applyVaultPayload(payload, sha = '') {
  applyAiKeys(extractAiKeys(payload), sha, extractProviders(payload));
}

export function getAiKey(providerId) {
  const p = String(providerId || '').trim();
  if (!p) return '';
  if (secrets.keys[p]) return secrets.keys[p];
  const stored = readStoredKeys();
  if (stored[p]) {
    secrets.keys[p] = stored[p];
    return stored[p];
  }
  return '';
}

export function hasAiKey(providerId) {
  return !!getAiKey(providerId);
}

export function clearAiKeys() {
  secrets.keys = {};
  secrets.ai = '';
  secrets.providers = null;
  ctx.needsSync = false;
  ctx.remoteSha = '';
  localStorage.removeItem(AI_KEYS_STORE);
  localStorage.removeItem(AI_PROVIDERS_STORE);
  localStorage.removeItem(LEGACY_CUSTOM_AIS_STORE);
  localStorage.removeItem(LEGACY_AI_KEY);
  localStorage.removeItem(VAULT_SHA_KEY);
  window.dispatchEvent(new CustomEvent('hg-keys-updated'));
}

// Tải keys.enc.json từ trang web (GitHub Pages / local)
export async function loadVault(baseUrl) {
  try {
    const r = await fetch(`${baseUrl}keys.enc.json`, { cache: 'no-store' });
    if (!r.ok) return null;
    const j = await r.json();
    return j?.v === 1 && j.data ? j : null;
  } catch { return null; }
}

async function deriveKey(password, salt, iterations, usages) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    usages,
  );
}

export async function unlock(vault, password) {
  const key = await deriveKey(password, unb64(vault.salt), vault.iter, ['decrypt']);
  try {
    const buf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(vault.iv) }, key, unb64(vault.data));
    return JSON.parse(new TextDecoder().decode(buf));
  } catch { throw new Error('Wrong password'); }
}

export async function encryptVault(payload, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, VAULT_ITER, ['encrypt']);
  const plain = new TextEncoder().encode(JSON.stringify(payload));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
  const out = {
    v: 1,
    kdf: 'PBKDF2-SHA256',
    iter: VAULT_ITER,
    salt: b64(salt),
    iv: b64(iv),
    data: b64(data),
  };
  // Tự kiểm tra giải mã lại được trước khi đẩy lên Git
  const back = await unlock(out, password);
  if (back.github !== payload.github) throw new Error('Encryption self-check failed');
  return out;
}

// Đọc bản public/keys.enc.json mới nhất trực tiếp từ GitHub API
export async function fetchGitVault(ghFn = ctx.gh, repo = ctx.repo) {
  if (!ghFn || !repo?.full_name) throw new Error('GitHub session or hino-git repository is not available.');
  const ref = repo.default_branch ? `?ref=${encodeURIComponent(repo.default_branch)}&_t=${Date.now()}` : `?_t=${Date.now()}`;
  const res = await ghFn(`/repos/${repo.full_name}/contents/${VAULT_PATH}${ref}`, { cache: 'no-store' });
  if (!res || Array.isArray(res) || !res.content) throw new Error(`${VAULT_PATH} not found in ${repo.full_name}.`);
  const parsed = JSON.parse(b64ToUtf8(res.content));
  if (parsed?.v !== 1 || !parsed.data) throw new Error(`Invalid vault format in ${VAULT_PATH}.`);
  return { vault: parsed, sha: res.sha, repo };
}

// Khi vừa đăng nhập bằng mật khẩu: kiểm tra ngay bản mới nhất trên Git (tránh độ trễ deploy GitHub Pages)
// Mật khẩu chỉ dùng trong phạm vi hàm này rồi huỷ ngay.
export async function unlockLatestFromGit(token, fallbackPayload, password) {
  const ghDirect = async (path) => {
    const r = await fetch(`https://api.github.com${path}`, {
      cache: 'no-store',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
    if (!r.ok) throw new Error(`${r.status}`);
    return r.json();
  };
  try {
    const user = await ghDirect('/user');
    let repoInfo = null;
    try {
      const r = await ghDirect(`/repos/${user.login}/hino-git`);
      repoInfo = { full_name: r.full_name, default_branch: r.default_branch || 'main' };
    } catch {
      return { payload: fallbackPayload, sha: '' };
    }
    const latest = await fetchGitVault(ghDirect, repoInfo);
    const decrypted = await unlock(latest.vault, password);
    if (decrypted.github !== token) return { payload: fallbackPayload, sha: '' };
    return { payload: decrypted, sha: latest.sha };
  } catch {
    return { payload: fallbackPayload, sha: '' };
  }
}

// Kiểm tra nền xem trên Git có bản public/keys.enc.json mới hơn bản đang cache trong trình duyệt không
export async function checkRemoteVaultSync() {
  if (!ctx.gh || !ctx.repo) return false;
  try {
    const latest = await fetchGitVault(ctx.gh, ctx.repo);
    ctx.remoteSha = latest.sha;
    const localSha = localStorage.getItem(VAULT_SHA_KEY) || '';
    ctx.needsSync = !!latest.sha && latest.sha !== localSha;
    window.dispatchEvent(new CustomEvent('hg-vault-sync', { detail: { needsSync: ctx.needsSync, sha: latest.sha } }));
    return ctx.needsSync;
  } catch {
    return false;
  }
}

// Đồng bộ lấy lại toàn bộ AI key & danh sách AI mới nhất từ Git (không lưu mật khẩu)
export async function syncKeysFromGitWithPassword() {
  const sessionToken = ctx.gh?.token?.() || '';
  if (!sessionToken || !ctx.repo) throw new Error('Not signed in to GitHub.');
  return uiPasswordAction({
    title: 'Sync Encrypted Keys from Git',
    message: `Enter your HINO Git login password to decrypt the latest AI keys & providers from ${ctx.repo.full_name}/${VAULT_PATH}. Password is never stored.`,
    placeholder: 'Login password',
    okText: 'Decrypt & Sync',
    onSubmit: async (password, setStatus) => {
      setStatus('Fetching vault from Git...');
      const latest = await fetchGitVault(ctx.gh, ctx.repo);
      setStatus('Verifying password...');
      let payload;
      try {
        payload = await unlock(latest.vault, password);
      } catch {
        throw new Error('Wrong password. Could not decrypt keys.enc.json.');
      }
      if (!payload?.github || payload.github !== sessionToken) {
        throw new Error('Password decrypted a different token than the active GitHub session.');
      }
      applyVaultPayload(payload, latest.sha);
      return { keys: extractAiKeys(payload), providers: extractProviders(payload) };
    },
  });
}

// Hàm lõi dùng chung: yêu cầu nhập mật khẩu -> giải mã & đối chiếu khớp token phiên -> transform payload -> mã hoá lại -> push lên Git
async function mutateVaultOnGit({ title, message, okText = 'Encrypt & Push', commitMessage, transform }) {
  const sessionToken = ctx.gh?.token?.() || '';
  if (!sessionToken || !ctx.gh || !ctx.repo) {
    throw new Error('Active GitHub session and hino-git repository are required to encrypt and push to Git.');
  }

  return uiPasswordAction({
    title,
    message,
    placeholder: 'Login password',
    okText,
    onSubmit: async (password, setStatus) => {
      const attemptPush = async (retryOnConflict) => {
        setStatus('Fetching latest vault...');
        const latest = await fetchGitVault(ctx.gh, ctx.repo);

        setStatus('Verifying password...');
        let payload;
        try {
          payload = await unlock(latest.vault, password);
        } catch {
          throw new Error('Wrong password. Cannot encrypt and push.');
        }

        // So sánh token giải mã với token phiên hiện tại để chắc chắn đúng phiên hợp lệ
        if (!payload?.github || payload.github !== sessionToken) {
          throw new Error('Session token mismatch. Password does not match the active GitHub token.');
        }

        const curKeys = extractAiKeys(payload);
        const curProviders = extractProviders(payload);
        const { nextKeys, nextProviders, result } = transform({ keys: curKeys, providers: curProviders });

        const nextPayload = { github: payload.github, aiKeys: nextKeys, providers: nextProviders };

        setStatus('Encrypting (PBKDF2)...');
        const encrypted = await encryptVault(nextPayload, password);
        const contentStr = JSON.stringify(encrypted, null, 2) + '\n';

        setStatus('Pushing to Git...');
        try {
          const putRes = await ctx.gh(`/repos/${ctx.repo.full_name}/contents/${VAULT_PATH}`, {
            method: 'PUT',
            body: JSON.stringify({
              message: commitMessage,
              content: utf8ToB64(contentStr),
              sha: latest.sha,
              branch: ctx.repo.default_branch,
            }),
          });
          const newSha = putRes?.content?.sha || '';
          applyAiKeys(nextKeys, newSha, nextProviders);
          return { keys: nextKeys, providers: nextProviders, sha: newSha, ...(result || {}) };
        } catch (err) {
          if (retryOnConflict && /^409\b/.test(err?.message || '')) {
            return attemptPush(false);
          }
          if (/^(403|404)\b/.test(err?.message || '')) {
            throw new Error(`${err.message} — GitHub token needs write permission on ${ctx.repo.full_name}.`);
          }
          throw err;
        }
      };

      return attemptPush(true);
    },
  });
}

// Nhập AI API key mới -> xác thực mật khẩu & token phiên -> mã hoá lại -> push lên Git
export async function saveAiKeyToGit(providerId, newKey, providerLabel = providerId) {
  const cleanKey = String(newKey || '').trim();
  if (!cleanKey) throw new Error('API key cannot be empty.');
  return mutateVaultOnGit({
    title: 'Verify Login Password',
    message: `Enter your login password to verify this session, encrypt the new ${providerLabel} API key, and push to ${ctx.repo?.full_name || 'hino-git'}/${VAULT_PATH}. Password is never saved.`,
    commitMessage: `Update encrypted ${providerId} API key`,
    transform: ({ keys, providers }) => ({
      nextKeys: { ...keys, [providerId]: cleanKey },
      nextProviders: providers,
    }),
  });
}

// Thêm hoặc sửa bất kỳ AI nào (kể cả Gemini / Anthropic / AI mới) và đồng bộ lên Git
export async function saveProviderToGit(providerInput, apiKey = '', { isEdit = false } = {}) {
  const norm = normalizeProvider(providerInput);
  if (!norm) throw new Error('Base URL and Model are required.');
  const cleanKey = String(apiKey || '').trim();
  return mutateVaultOnGit({
    title: isEdit ? 'Save AI Changes' : 'Add AI Provider',
    message: `Enter your login password to verify this session, encrypt "${norm.name}" (${norm.defaultModel})${cleanKey ? ' + API key' : ''}, and push to ${ctx.repo?.full_name || 'hino-git'}/${VAULT_PATH}. Password is never saved.`,
    okText: isEdit ? 'Save & Push to Git' : 'Add & Push to Git',
    commitMessage: `${isEdit ? 'Update' : 'Add'} AI provider: ${norm.name}`,
    transform: ({ keys, providers }) => {
      const idx = providers.findIndex((p) => p.id === norm.id);
      const nextProviders = idx >= 0
        ? providers.map((p, i) => (i === idx ? norm : p))
        : [...providers, norm];
      const nextKeys = cleanKey ? { ...keys, [norm.id]: cleanKey } : { ...keys };
      return { nextKeys, nextProviders, result: { provider: norm } };
    },
  });
}

// Xoá bất kỳ AI nào khỏi danh sách AI trên Git
export async function deleteProviderFromGit(providerId, providerLabel = providerId) {
  return mutateVaultOnGit({
    title: 'Delete AI Provider',
    message: `Enter your login password to remove "${providerLabel}" from ${ctx.repo?.full_name || 'hino-git'}/${VAULT_PATH}. Password is never saved.`,
    okText: 'Delete & Push',
    commitMessage: `Remove AI provider: ${providerId}`,
    transform: ({ keys, providers }) => {
      const nextProviders = providers.filter((p) => p.id !== providerId);
      const nextKeys = { ...keys };
      delete nextKeys[providerId];
      return { nextKeys, nextProviders };
    },
  });
}
