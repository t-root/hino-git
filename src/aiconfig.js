// Cấu hình AI dùng chung cho mọi dự án: mọi nhà cung cấp AI (kể cả 2 AI mặc định ban đầu) đều đồng cấp, có thể thêm, sửa, xoá và đồng bộ lên Git.
import {
  DEFAULT_PROVIDERS, getProviders, getAiKey, hasAiKey, saveAiKeyToGit,
  saveProviderToGit, deleteProviderFromGit, syncKeysFromGitWithPassword, isVaultSyncNeeded,
} from './vault.js';

export const AI_PROVIDER = 'hino-git-ai-provider';
export const AI_KEY = 'hino-git-ai-key';
export const AI_MODEL = 'hino-git-ai-model';
const AUTO = 'hino-git-auto';
const VOICE = 'hino-git-voice';
const CFG = 'hino-git-ai-cfg';

const API_FORMATS = [
  ['openai', 'OpenAI-compatible (/chat/completions)'],
  ['gemini', 'Google Gemini (/models/…:generateContent)'],
  ['anthropic', 'Anthropic Claude (/messages)'],
];

export function getAllProviders() {
  const all = {};
  for (const p of getProviders()) {
    all[p.id] = {
      ...p,
      keyLabel: `${p.name} API key`,
      keyPlaceholder: p.keyPlaceholder || (p.apiFormat === 'gemini' ? 'AIza...' : p.apiFormat === 'anthropic' ? 'sk-ant-...' : 'sk-...'),
      keyUrl: p.keyUrl || '',
    };
  }
  return all;
}

export const getProvider = () => {
  const list = getProviders();
  if (!list.length) return '';
  const saved = (localStorage.getItem(AI_PROVIDER) || '').trim();
  return saved && list.some((p) => p.id === saved) ? saved : list[0].id;
};

export const getProviderInfo = (id = getProvider()) => {
  const all = getAllProviders();
  if (id && all[id]) return all[id];
  const first = Object.values(all)[0];
  return first || null;
};

export const getModel = () => {
  const info = getProviderInfo();
  if (!info) return '';
  const saved = (localStorage.getItem(AI_MODEL) || '').trim();
  if (!saved) return info.defaultModel;
  if (info.apiFormat === 'gemini' && (saved.startsWith('claude-') || saved === 'gemini-2.5-flash' || saved === 'gemini-2.0-flash')) return info.defaultModel;
  if (info.apiFormat === 'anthropic' && saved.startsWith('gemini-')) return info.defaultModel;
  return saved;
};

export const isAuto = () => localStorage.getItem(AUTO) === '1';
export const setAuto = (on) => { localStorage.setItem(AUTO, on ? '1' : '0'); window.dispatchEvent(new CustomEvent('hg-auto', { detail: !!on })); };
export const isVoice = () => localStorage.getItem(VOICE) === '1';

// Thiết lập chi tiết của agent. type: num | bool | select | text. Mỗi mục có mô tả ngắn hiện ngay dưới ô.
export const SCHEMA = [
  { title: 'API Loop' },
  { k: 'maxSteps', type: 'num', min: 1, max: 200, def: 40, label: 'Max API steps per turn', hint: 'Each step = one AI call + executing requested tools. Stops when limit is reached.' },
  { k: 'maxTokens', type: 'num', min: 256, max: 64000, def: 8192, label: 'max_tokens per call', hint: 'Limits response length. Larger files require a higher value.' },
  { k: 'stream', type: 'bool', def: true, label: 'Stream text while replying' },
  { k: 'cache', type: 'bool', def: true, label: 'Prompt caching', hint: 'Cheaper and faster for longer conversations.' },
  { k: 'retries', type: 'num', min: 0, max: 8, def: 3, label: 'Auto-retries on rate limit / overload' },
  { k: 'trimOld', type: 'bool', def: true, label: 'Trim old tool outputs from history', hint: 'Saves tokens by truncating older file/log outputs while keeping recent turns intact.' },
  { title: 'Agent Permissions' },
  { k: 'approveWrites', type: 'bool', def: false, label: 'Ask approval before writing / editing files', hint: 'Off = commit immediately after writing. "Auto-approve" above still bypasses prompts.' },
  { k: 'workBranch', type: 'select', def: 'agent', opts: [['agent', 'Ask before creating task branch (safe)'], ['auto', 'Auto-create task branch without asking'], ['default', 'Commit directly to default branch']], label: 'Commit target' },
  { k: 'allowDelete', type: 'bool', def: true, label: 'Allow deleting files' },
  { k: 'allowWorkflow', type: 'bool', def: true, label: 'Allow GitHub Actions / Pull Requests' },
  { title: 'Read / Search Limits' },
  { k: 'readLimit', type: 'num', min: 2000, max: 400000, def: 40000, label: 'Max characters per tool output' },
  { k: 'listLimit', type: 'num', min: 50, max: 5000, def: 500, label: 'Max files when listing' },
  { k: 'searchLimit', type: 'num', min: 5, max: 500, def: 60, label: 'Max matching lines when searching' },
  { k: 'searchFiles', type: 'num', min: 20, max: 2000, def: 300, label: 'Max files scanned in content search', hint: 'Each uncached file uses 1 GitHub API request (cached afterwards).' },
  { title: 'Custom Instructions' },
  { k: 'extra', type: 'text', def: '', label: 'Extra instructions for HINO (appended to system prompt)', hint: 'E.g. naming conventions, commit style, protected directories.' },
];
export const DEFAULTS = Object.fromEntries(SCHEMA.filter((f) => f.k).map((f) => [f.k, f.def]));

export function getCfg() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(CFG) || '{}'); } catch { /* hỏng thì dùng mặc định */ }
  const out = { ...DEFAULTS };
  for (const f of SCHEMA.filter((x) => x.k)) {
    const v = s[f.k];
    if (v === undefined) continue;
    if (f.type === 'num') out[f.k] = Math.min(f.max, Math.max(f.min, Math.round(Number(v)) || f.def));
    else if (f.type === 'bool') out[f.k] = !!v;
    else if (f.type === 'select') out[f.k] = f.opts.some(([o]) => o === v) ? v : f.def;
    else out[f.k] = String(v);
  }
  return out;
}
const setCfg = (k, v) => { let s = {}; try { s = JSON.parse(localStorage.getItem(CFG) || '{}'); } catch { /* bỏ qua */ } s[k] = v; localStorage.setItem(CFG, JSON.stringify(s)); };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Nút "AI" + khung cấu hình bật/tắt. Dùng chung một cái duy nhất, nằm cạnh nút điều khiển tay.
export function createAiConfig() {
  const wrap = document.createElement('div');
  wrap.className = 'ai-cfg';
  const fields = SCHEMA.map((f) => {
    if (f.title) return `<h4 class="ai-h">${esc(f.title)}</h4>`;
    const hint = f.hint ? `<small>${esc(f.hint)}</small>` : '';
    if (f.type === 'bool') return `<label class="chk"><input type="checkbox" data-k="${f.k}" /> ${esc(f.label)}</label>${hint}`;
    if (f.type === 'select') return `<label>${esc(f.label)}<select data-k="${f.k}">${f.opts.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('')}</select></label>${hint}`;
    if (f.type === 'text') return `<label>${esc(f.label)}<textarea data-k="${f.k}" rows="3" spellcheck="false"></textarea></label>${hint}`;
    return `<label>${esc(f.label)}<input type="number" data-k="${f.k}" min="${f.min}" max="${f.max}" step="1" /></label>${hint}`;
  }).join('');
  wrap.innerHTML = `
    <button type="button" class="ai-btn" title="Global AI settings">AI</button>
    <form class="ai-pop" hidden onsubmit="return false">
      <button type="button" id="ai-close">← Back to menu</button>
      <label>AI Provider<select id="ai-provider"></select></label>
      <small id="ai-base-info" hidden></small>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px">
        <button type="button" id="ai-add-btn">+ Add AI</button>
        <button type="button" id="ai-edit-btn">Edit AI</button>
        <button type="button" class="danger" id="ai-del-btn">Delete AI</button>
      </div>
      <div id="ai-form-box" hidden style="display:flex;flex-direction:column;gap:8px;padding:8px;border:1px solid var(--bd);background:#00000066">
        <strong id="ai-form-title" style="font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--ac)">Add AI Provider</strong>
        <label>AI Name<input id="ai-f-name" placeholder="e.g. OpenAI, DeepSeek, Gemini..." autocomplete="off" spellcheck="false" /></label>
        <label>API Format<select id="ai-f-fmt">${API_FORMATS.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('')}</select></label>
        <label>Base URL<input id="ai-f-url" placeholder="https://api.openai.com/v1" autocomplete="off" spellcheck="false" /></label>
        <label>Default Model<input id="ai-f-model" placeholder="gpt-4o / deepseek-chat" autocomplete="off" spellcheck="false" /></label>
        <label>API Key (optional)<input type="password" id="ai-f-key" placeholder="sk-... (leave empty to keep existing)" autocomplete="off" spellcheck="false" /></label>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
          <button type="button" id="ai-f-cancel">Cancel</button>
          <button type="button" class="primary" id="ai-f-save">Save &amp; Push</button>
        </div>
      </div>
      <label><span><span id="ai-key-lbl">API key</span><span id="ai-key-link-wrap" hidden> (<a id="ai-key-link" target="_blank" rel="noopener" href="#">Get key</a>)</span></span><input type="password" id="ai-key" autocomplete="off" spellcheck="false" /></label>
      <button type="button" class="primary" id="ai-key-save" disabled>Encrypt &amp; Push Key to Git</button>
      <button type="button" id="ai-key-sync">Sync Keys from Git</button>
      <small id="ai-key-msg" hidden></small>
      <label>Model<input id="ai-model" list="ai-models" spellcheck="false" /></label>
      <datalist id="ai-models"></datalist>
      <hr class="dr-sep" />
      <label class="chk"><input type="checkbox" id="ai-auto" /> Auto-approve changes (skip confirmation)</label>
      <label class="chk"><input type="checkbox" id="ai-voice" /> HINO speaks replies aloud</label>
      ${fields}
      <button type="button" id="ai-reset">Reset advanced settings to defaults</button>
      <small>All AI providers &amp; API keys are encrypted with your login password and synced to Git. Password is never stored.</small>
    </form>`;

  const pop = wrap.querySelector('.ai-pop');
  const prov = wrap.querySelector('#ai-provider'), baseInfo = wrap.querySelector('#ai-base-info');
  const addBtn = wrap.querySelector('#ai-add-btn'), editBtn = wrap.querySelector('#ai-edit-btn'), delBtn = wrap.querySelector('#ai-del-btn');
  const formBox = wrap.querySelector('#ai-form-box'), formTitle = wrap.querySelector('#ai-form-title');
  const fName = wrap.querySelector('#ai-f-name'), fFmt = wrap.querySelector('#ai-f-fmt'), fUrl = wrap.querySelector('#ai-f-url'), fModel = wrap.querySelector('#ai-f-model'), fKey = wrap.querySelector('#ai-f-key');
  const fCancel = wrap.querySelector('#ai-f-cancel'), fSave = wrap.querySelector('#ai-f-save');
  const keyLbl = wrap.querySelector('#ai-key-lbl'), keyLinkWrap = wrap.querySelector('#ai-key-link-wrap'), keyLink = wrap.querySelector('#ai-key-link');
  const key = wrap.querySelector('#ai-key'), keySave = wrap.querySelector('#ai-key-save'), keySync = wrap.querySelector('#ai-key-sync'), keyMsg = wrap.querySelector('#ai-key-msg');
  const model = wrap.querySelector('#ai-model'), modelList = wrap.querySelector('#ai-models');
  const auto = wrap.querySelector('#ai-auto'), voice = wrap.querySelector('#ai-voice');
  const inputs = [...wrap.querySelectorAll('[data-k]')];

  let loadedModelsTag = '';
  let formMode = null; // null | 'add' | 'edit'
  let editingId = '';

  const showKeyMsg = (text, isErr = false) => {
    keyMsg.textContent = text || '';
    keyMsg.hidden = !text;
    keyMsg.style.color = isErr ? 'var(--err)' : 'var(--ac)';
  };

  const closeForm = () => {
    formMode = null;
    editingId = '';
    formBox.hidden = true;
    formBox.style.display = 'none';
    fName.value = '';
    fUrl.value = '';
    fModel.value = '';
    fKey.value = '';
  };
  closeForm();

  const openForm = (mode) => {
    if (formMode === mode) { closeForm(); return; }
    formMode = mode;
    formBox.hidden = false;
    formBox.style.display = 'flex';
    if (mode === 'edit') {
      const p = getProviderInfo();
      if (!p) { closeForm(); return; }
      editingId = p.id;
      formTitle.textContent = `Edit AI: ${p.name}`;
      fSave.textContent = 'Save & Push';
      fName.value = p.name;
      fFmt.value = p.apiFormat || 'openai';
      fUrl.value = p.baseUrl || '';
      fModel.value = p.defaultModel || '';
      fKey.value = '';
      fKey.placeholder = hasAiKey(p.id) ? 'Leave empty to keep existing key' : p.keyPlaceholder;
    } else {
      editingId = '';
      formTitle.textContent = 'Add AI Provider';
      fSave.textContent = 'Add & Push';
      fName.value = '';
      fFmt.value = 'openai';
      fUrl.value = '';
      fModel.value = '';
      fKey.value = '';
      fKey.placeholder = 'sk-... (optional)';
    }
    setTimeout(() => fName.focus(), 0);
  };

  const loadRemoteModels = async () => {
    const info = getProviderInfo();
    if (!info || !info.baseUrl) return;
    const k = getAiKey(info.id);
    const tag = `${info.id}:${info.apiFormat}:${info.baseUrl}:${k}`;
    if (tag === loadedModelsTag) return;
    if (info.apiFormat === 'gemini') {
      if (!k) return;
      loadedModelsTag = tag;
      try {
        const endpoint = `${info.baseUrl.replace(/\/+$/, '')}/models?pageSize=100`;
        const r = await fetch(endpoint, { headers: { 'x-goog-api-key': k } });
        if (!r.ok) return;
        const list = ((await r.json()).models || [])
          .filter((m) => m.supportedGenerationMethods?.includes('generateContent') && /gemini/i.test(m.name))
          .map((m) => m.name.replace(/^models\//, ''));
        const merged = Array.from(new Set([info.defaultModel, ...list]));
        if (merged.length && getProvider() === info.id) modelList.innerHTML = merged.map((m) => `<option value="${esc(m)}">`).join('');
      } catch { /* giữ danh sách mặc định */ }
    } else if (info.apiFormat === 'openai') {
      loadedModelsTag = tag;
      try {
        const endpoint = `${info.baseUrl.replace(/\/chat\/completions$/i, '').replace(/\/+$/, '')}/models`;
        const headers = k ? { Authorization: `Bearer ${k}` } : {};
        const r = await fetch(endpoint, { headers });
        if (!r.ok) return;
        const j = await r.json();
        const list = (j.data || j.models || []).map((m) => (typeof m === 'string' ? m : m?.id)).filter(Boolean);
        const merged = Array.from(new Set([info.defaultModel, ...list]));
        if (merged.length && getProvider() === info.id) modelList.innerHTML = merged.map((m) => `<option value="${esc(m)}">`).join('');
      } catch { /* giữ danh sách mặc định */ }
    }
  };

  const syncVaultBtn = () => {
    if (isVaultSyncNeeded()) {
      keySync.textContent = 'New Encrypted Keys on Git — Unlock to Sync';
      keySync.classList.add('primary');
    } else {
      keySync.textContent = 'Sync Keys from Git';
      keySync.classList.remove('primary');
    }
  };

  const syncProviderUI = () => {
    const all = getAllProviders();
    const list = Object.values(all);
    const pid = getProvider();
    const p = all[pid] || list[0] || null;

    if (!list.length) {
      prov.innerHTML = '<option value="">(No AI configured — click + Add AI)</option>';
      prov.disabled = true;
      editBtn.disabled = true;
      delBtn.disabled = true;
      key.disabled = true;
      keySave.disabled = true;
      model.disabled = true;
      model.value = '';
      modelList.innerHTML = '';
      baseInfo.hidden = true;
      keyLbl.textContent = 'API key';
      keyLinkWrap.hidden = true;
      syncVaultBtn();
      return;
    }

    prov.disabled = false;
    editBtn.disabled = false;
    delBtn.disabled = false;
    key.disabled = false;
    model.disabled = false;

    prov.innerHTML = list.map((item) => `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join('');
    prov.value = p.id;
    baseInfo.textContent = `${p.baseUrl} (${p.apiFormat})`;
    baseInfo.hidden = false;

    keyLbl.textContent = p.keyLabel;
    if (p.keyUrl) {
      keyLink.href = p.keyUrl;
      keyLinkWrap.hidden = false;
    } else {
      keyLinkWrap.hidden = true;
    }
    key.placeholder = hasAiKey(p.id) ? 'Saved & synced (enter new key to replace)' : p.keyPlaceholder;
    keySave.disabled = !key.value.trim();
    syncVaultBtn();
    modelList.innerHTML = (p.models || [p.defaultModel]).map((m) => `<option value="${esc(m)}">`).join('');
    model.value = getModel();
    loadRemoteModels();
  };

  const fill = () => {
    key.value = '';
    showKeyMsg('');
    closeForm();
    syncProviderUI();
    auto.checked = isAuto();
    voice.checked = isVoice();
    const c = getCfg();
    inputs.forEach((el) => { const v = c[el.dataset.k]; if (el.type === 'checkbox') el.checked = v; else el.value = v; });
  };

  const saveKey = async () => {
    const p = getProviderInfo();
    if (!p) return;
    const k = key.value.trim();
    if (!k) return;
    showKeyMsg('');
    try {
      const res = await saveAiKeyToGit(p.id, k, p.name);
      if (res?.ok) {
        key.value = '';
        keySave.disabled = true;
        syncProviderUI();
        showKeyMsg(`Encrypted & pushed ${p.name} key to Git ✓`);
      }
    } catch (err) {
      showKeyMsg(err?.message || String(err), true);
    }
  };

  const submitProviderForm = async () => {
    const isEdit = formMode === 'edit' && !!editingId;
    const baseUrl = fUrl.value.trim().replace(/\/+$/, '');
    const defModel = fModel.value.trim();
    const name = fName.value.trim();
    const apiFormat = fFmt.value;
    const apiKey = fKey.value.trim();
    if (!/^https?:\/\/.+/i.test(baseUrl)) { showKeyMsg('Base URL must start with http:// or https://', true); fUrl.focus(); return; }
    if (!defModel) { showKeyMsg('Default Model is required.', true); fModel.focus(); return; }
    showKeyMsg('');
    const existing = isEdit ? getProviderInfo(editingId) : null;
    const payload = {
      ...(existing ? { id: existing.id, models: existing.models, keyUrl: existing.keyUrl, keyPlaceholder: existing.keyPlaceholder } : {}),
      name,
      apiFormat,
      baseUrl,
      defaultModel: defModel,
    };
    try {
      const res = await saveProviderToGit(payload, apiKey, { isEdit });
      if (res?.ok && res.result?.provider) {
        const saved = res.result.provider;
        localStorage.setItem(AI_PROVIDER, saved.id);
        localStorage.setItem(AI_MODEL, saved.defaultModel);
        closeForm();
        syncProviderUI();
        showKeyMsg(`${isEdit ? 'Updated' : 'Added'} "${saved.name}" & pushed to Git ✓`);
      }
    } catch (err) {
      showKeyMsg(err?.message || String(err), true);
    }
  };

  wrap.querySelector('.ai-btn').onclick = () => { pop.hidden = !pop.hidden; if (!pop.hidden) fill(); };
  wrap.querySelector('#ai-close').onclick = () => { pop.hidden = true; };
  wrap.querySelector('#ai-reset').onclick = () => { localStorage.removeItem(CFG); fill(); };
  prov.onchange = () => {
    const all = getAllProviders();
    const p = all[prov.value];
    if (!p) return;
    localStorage.setItem(AI_PROVIDER, p.id);
    localStorage.setItem(AI_MODEL, p.defaultModel);
    key.value = '';
    showKeyMsg('');
    if (formMode === 'edit') closeForm();
    syncProviderUI();
  };
  addBtn.onclick = () => openForm('add');
  editBtn.onclick = () => openForm('edit');
  fCancel.onclick = closeForm;
  fSave.onclick = submitProviderForm;
  [fName, fUrl, fModel, fKey].forEach((el) => {
    el.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); submitProviderForm(); } };
  });
  delBtn.onclick = async () => {
    const p = getProviderInfo();
    if (!p) return;
    showKeyMsg('');
    try {
      const res = await deleteProviderFromGit(p.id, p.name);
      if (res?.ok) {
        closeForm();
        const next = getProviders()[0];
        if (next) {
          localStorage.setItem(AI_PROVIDER, next.id);
          localStorage.setItem(AI_MODEL, next.defaultModel);
        } else {
          localStorage.removeItem(AI_PROVIDER);
          localStorage.removeItem(AI_MODEL);
        }
        syncProviderUI();
        showKeyMsg(`Deleted "${p.name}" from AI list & Git ✓`);
      }
    } catch (err) {
      showKeyMsg(err?.message || String(err), true);
    }
  };
  key.oninput = () => { keySave.disabled = !key.value.trim(); };
  key.onkeydown = (e) => { if (e.key === 'Enter' && key.value.trim()) { e.preventDefault(); saveKey(); } };
  keySave.onclick = saveKey;
  keySync.onclick = async () => {
    showKeyMsg('');
    try {
      const res = await syncKeysFromGitWithPassword();
      if (res?.ok) {
        syncProviderUI();
        showKeyMsg('Synced latest encrypted keys & AI list from Git ✓');
      }
    } catch (err) {
      showKeyMsg(err?.message || String(err), true);
    }
  };
  model.onchange = () => {
    const p = getProviderInfo();
    if (p) localStorage.setItem(AI_MODEL, model.value.trim() || p.defaultModel);
  };
  auto.onchange = () => setAuto(auto.checked);
  window.addEventListener('hg-auto', () => { auto.checked = isAuto(); });
  window.addEventListener('hg-keys-updated', () => { if (!pop.hidden) syncProviderUI(); else syncVaultBtn(); });
  window.addEventListener('hg-vault-sync', () => { syncVaultBtn(); });
  voice.onchange = () => { localStorage.setItem(VOICE, voice.checked ? '1' : '0'); if (!voice.checked) window.speechSynthesis?.cancel(); };
  inputs.forEach((el) => {
    el.onchange = () => {
      setCfg(el.dataset.k, el.type === 'checkbox' ? el.checked : el.value);
      const v = getCfg()[el.dataset.k]; // hiện lại giá trị đã được ép về khoảng hợp lệ
      if (el.type !== 'checkbox') el.value = v;
    };
  });
  if (!wrap.closest('.hino-menu')) addEventListener('pointerdown', (e) => { if (!pop.hidden && !wrap.contains(e.target)) pop.hidden = true; });
  return wrap;
}
export { DEFAULT_PROVIDERS };
