import * as THREE from 'three';
import { initUniverse } from './scene.js';
import { initHandControl, placeChip } from './hand/index.js';
import { openWorkspace } from './workspace.js';
import {
  loadVault, unlock, unlockLatestFromGit, applyVaultPayload,
  clearAiKeys, setVaultContext, checkRemoteVaultSync,
} from './vault.js';
import { initAutoScroll } from './autoscroll.js';
import { initCaret } from './caret.js';
import { getDraftSummaryByRepo } from './drafts.js';

const API = 'https://api.github.com';
const KEY = 'hino-git-token';

let universe;
let vault = null; // keys.enc.json nếu có: trang hỏi mật khẩu thay vì token
const state = { token: localStorage.getItem(KEY) || '', user: null, repos: [], q: '', error: '' };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ago = (d) => (d ? new Date(d).toLocaleDateString('en-US') : '-');

async function gh(path, opts = {}) {
  const res = await fetch(path.startsWith('http') ? path : API + path, {
    ...opts,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${state.token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new Error(`${res.status}: ${j.message || res.statusText}`);
  }
  return res.status === 204 ? null : res.json();
}
gh.token = () => state.token;

async function loadAll() {
  state.error = '';
  state.user = await gh('/user');
  const all = [];
  for (let page = 1; ; page++) {
    const part = await gh(`/user/repos?per_page=100&page=${page}&affiliation=owner,collaborator,organization_member&sort=pushed`);
    all.push(...part);
    if (part.length < 100) break;
  }
  const ownHino = all.find((r) => r.name.toLowerCase() === 'hino-git' && r.owner?.login?.toLowerCase() === state.user.login.toLowerCase());
  const anyHino = ownHino || all.find((r) => r.name.toLowerCase() === 'hino-git' && r.permissions?.push) || all.find((r) => r.name.toLowerCase() === 'hino-git');
  setVaultContext({
    gh,
    repo: anyHino || { full_name: `${state.user.login}/hino-git`, default_branch: 'main' },
  });
  state.repos = all.filter((r) => !r.archived && r.name.toLowerCase() !== 'hino-git').sort((a, b) => new Date(b.pushed_at) - new Date(a.pushed_at));
}

let hud = [];
let listEl = null, linksEl = null, linkCleanup = null;
// hiệu ứng chữ chạy từ từ như đang viết (kèm con trỏ nhấp nháy)
const typeTimers = new Set();
function cancelTyping() { typeTimers.forEach(clearTimeout); typeTimers.clear(); }
function typeText(el, delayMs, msPerChar = 28) {
  const full = el.textContent;
  if (!full) return 0;
  el.textContent = '';
  el.classList.add('typing');
  let i = 0;
  const step = () => {
    i++;
    el.textContent = full.slice(0, i);
    if (i < full.length) { const id = setTimeout(step, msPerChar); typeTimers.add(id); } else el.classList.remove('typing');
  };
  const id = setTimeout(step, delayMs);
  typeTimers.add(id);
  return delayMs + full.length * msPerChar;
}
function clearHud() { document.body.classList.remove('menu-open', 'searching'); cancelTyping(); universe.setCoreScale(1); placeChip(null, false); hud.forEach((o) => universe.removePanel(o)); hud = []; listEl?.remove(); listEl = null; linksEl?.remove(); linksEl = null; linkCleanup?.(); linkCleanup = null; }
function holoEl(html, w) {
  const el = document.createElement('div');
  el.className = 'holo hud';
  el.style.width = `${Math.min(w, Math.round(innerWidth * 0.9))}px`;
  el.innerHTML = html;
  return el;
}

function viewLogin() {
  clearHud();
  universe.setMode('bg');
  const locked = !!vault;
  const el = holoEl(`
    <div class="holo-bar"><span>HINO GIT</span></div>
    <div class="holo-body pad login">
      <input id="tk" type="password" placeholder="${locked ? 'Password' : 'GitHub personal access token'}" autocomplete="${locked ? 'current-password' : 'off'}" />
      <div class="err">${esc(state.error)}</div>
      <button class="primary" id="go">${locked ? 'Unlock' : 'Sign in'}</button>
    </div>`, 460);
  hud.push(universe.addPanel(el, { pos: [0, 0, 22], dist: 38, billboard: true }));
  const input = el.querySelector('#tk');
  const submit = async () => {
    if (!locked) { state.token = input.value.trim(); return start(); }
    const goBtn = el.querySelector('#go');
    const pw = input.value; // giữ nguyên mật khẩu, không trim, không lưu ở đâu
    try {
      goBtn.disabled = true;
      goBtn.textContent = 'Decrypting...';
      const k = await unlock(vault, pw);
      state.token = k.github;
      goBtn.textContent = 'Syncing keys from Git...';
      const { payload, sha } = await unlockLatestFromGit(k.github, k, pw);
      input.value = '';
      applyVaultPayload(payload, sha);
      await start();
    } catch (e) { input.value = ''; state.error = e.message; viewLogin(); }
  };
  el.querySelector('#go').onclick = submit;
  input.onkeydown = (e) => { if (e.key === 'Enter') submit(); };
}

function viewHome() {
  clearHud();
  document.title = 'HINO Git';
  universe.setMode('home');
  universe.setRepos(state.repos);
  const collabRepos = state.repos.filter((r) => !r.permissions?.admin);
  const el = holoEl(`
    <div class="holo-bar slim"><span>${esc(state.user.login)}</span><button type="button" id="search-open" class="search-trigger" title="Search projects" aria-label="Search projects"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/></svg></button><div class="ai-cfg"><button type="button" id="newrepo" title="Create, rename, leave, or delete GitHub repos">Manage repos</button><form class="ai-pop" id="newform" hidden><button type="button" id="nr-close">← Back to menu</button><div class="nr-tabs" role="tablist"><button type="button" class="nr-tab on" role="tab" data-nr-tab="create">Create repo</button><button type="button" class="nr-tab" role="tab" data-nr-tab="manage">Manage repo</button>${collabRepos.length ? '<button type="button" class="nr-tab" role="tab" data-nr-tab="collab">Collaborator</button>' : ''}</div><div class="nr-pane" id="nr-pane-create"><label>Repo name<input id="nr-name" placeholder="new-repo-name" autocomplete="off" spellcheck="false" /></label><label>Description<input id="nr-desc" autocomplete="off" /></label><label class="chk"><input type="checkbox" id="nr-priv" checked /> Private</label><div class="err" id="nr-err"></div><button class="primary" id="nr-go">Create repo</button></div><div class="nr-pane" id="nr-pane-manage" hidden><input id="dr-q" placeholder="Search repo..." autocomplete="off" spellcheck="false" /><div class="dr-list" id="dr-sel" role="listbox">${state.repos.filter((r) => r.permissions?.admin).map((r) => `<div class="dr-opt" role="option" tabindex="0" data-v="${esc(r.full_name)}">${esc(r.full_name)}${r.private ? ' [PRIVATE]' : ''}</div>`).join('')}<div class="dr-empty" id="dr-empty" hidden>No matching repo</div></div><div class="dr-actions" id="dr-actions" hidden><label>New name<input id="dr-name" placeholder="Select a repo above..." autocomplete="off" spellcheck="false" disabled /></label><div class="err" id="dr-err"></div><button type="button" class="primary" id="dr-ren" disabled>Rename repo</button><button type="button" id="dr-vis" disabled>Toggle Public / Private</button><button type="button" id="dr-copy" disabled>Copy git clone command</button><button type="button" class="danger" id="dr-go" disabled>Delete repo</button></div></div>${collabRepos.length ? `<div class="nr-pane" id="nr-pane-collab" hidden><div class="dr-lbl">Leave collaborator repo</div><div class="dr-list" id="lv-sel" role="listbox">${collabRepos.map((r) => `<div class="dr-opt" role="option" tabindex="0" data-v="${esc(r.full_name)}">${esc(r.full_name)}</div>`).join('')}</div><div class="err" id="lv-err"></div><button type="button" class="danger" id="lv-go" disabled>Leave repo</button></div>` : ''}</form></div><button id="out" title="Sign out">Sign out</button></div>
    ${state.error ? `<div class="err slim-err">${esc(state.error)}</div>` : ''}`, 760);
  el.classList.add('hino-menu'); // menu dạng popup: ẩn, bấm vào HINO mới hiện
  el.style.display = 'none';
  document.body.appendChild(el);
  hud.push({ element: el });
  const menuTitle = el.querySelector('.holo-bar > span'), menuTitleText = menuTitle.textContent;
  let menuReset = () => {};
  const setMenu = (v) => { if (!v) menuReset(); document.body.classList.toggle('menu-open', v); el.style.display = v ? '' : 'none'; if (v) { menuTitle.textContent = menuTitleText; typeText(menuTitle, 120, 45); } };
  placeChip(el.querySelector('.holo-bar')); // nút điều khiển tay nằm ngay trong thanh tìm kiếm
  const nf = el.querySelector('#newform');
  let resetDr = () => {};
  const setNrTab = (tab) => {
    nf.querySelectorAll('[data-nr-tab]').forEach((b) => b.classList.toggle('on', b.dataset.nrTab === tab));
    const pCreate = nf.querySelector('#nr-pane-create');
    const pManage = nf.querySelector('#nr-pane-manage');
    const pCollab = nf.querySelector('#nr-pane-collab');
    if (pCreate) pCreate.hidden = tab !== 'create';
    if (pManage) pManage.hidden = tab !== 'manage';
    if (pCollab) pCollab.hidden = tab !== 'collab';
    if (tab === 'create') el.querySelector('#nr-name')?.focus();
    else if (tab === 'manage') el.querySelector('#dr-q')?.focus();
  };
  nf.querySelectorAll('[data-nr-tab]').forEach((b) => { b.onclick = () => setNrTab(b.dataset.nrTab); });
  el.querySelector('#nr-close').onclick = () => { nf.hidden = true; resetDr(); };
  el.querySelector('#newrepo').onclick = () => { nf.hidden = !nf.hidden; if (!nf.hidden) { resetDr(); setNrTab('create'); } };
  nf.onsubmit = async (e) => {
    e.preventDefault();
    const name = el.querySelector('#nr-name').value.trim(), err = el.querySelector('#nr-err'), go = el.querySelector('#nr-go');
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(name)) { err.textContent = 'Only letters, numbers, . _ - allowed'; return; }
    err.textContent = ''; go.disabled = true; go.textContent = 'Creating...';
    try {
      const r = await gh('/user/repos', { method: 'POST', body: JSON.stringify({ name, description: el.querySelector('#nr-desc').value.trim(), private: el.querySelector('#nr-priv').checked, auto_init: false }) });
      state.repos = [r, ...state.repos];
      viewHome();
      openRepo(r, universe.positionOf(r.full_name), true); // vào luôn repo vừa tạo
    } catch (x) { err.textContent = x.message; go.disabled = false; go.textContent = 'Create repo'; }
  };
  // đổi tên / đổi visibility / copy clone / xoá repo
  { const sel = el.querySelector('#dr-sel'), drQ = el.querySelector('#dr-q'), drEmpty = el.querySelector('#dr-empty'), drActions = el.querySelector('#dr-actions'), drName = el.querySelector('#dr-name'), ren = el.querySelector('#dr-ren'), vis = el.querySelector('#dr-vis'), copyBtn = el.querySelector('#dr-copy'), go = el.querySelector('#dr-go'), err = el.querySelector('#dr-err');
    let armed = null;
    const disarm = () => { clearTimeout(armed); armed = null; go.textContent = 'Delete repo'; };
    let pick = '';
    const filterDr = () => {
      const q = drQ.value.trim().toLowerCase();
      let shown = 0;
      sel.querySelectorAll('.dr-opt').forEach((o) => {
        const match = !q || o.dataset.v.toLowerCase().includes(q) || o.textContent.toLowerCase().includes(q);
        o.hidden = !match;
        if (match) shown++;
      });
      if (drEmpty) drEmpty.hidden = shown > 0;
    };
    drQ.oninput = filterDr;
    drQ.onkeydown = (e) => { if (e.key === 'Enter') e.preventDefault(); };
    resetDr = () => {
      pick = '';
      disarm();
      drQ.value = '';
      filterDr();
      sel.querySelectorAll('.dr-opt.on').forEach((x) => x.classList.remove('on'));
      drActions.hidden = true;
      drName.value = '';
      drName.disabled = ren.disabled = vis.disabled = copyBtn.disabled = go.disabled = true;
      err.textContent = '';
    };
    const choose = (o) => {
      pick = o.dataset.v;
      const rObj = state.repos.find((x) => x.full_name === pick);
      sel.querySelectorAll('.dr-opt').forEach((x) => x.classList.toggle('on', x === o));
      disarm();
      drActions.hidden = false;
      drName.disabled = false; drName.value = pick.split('/')[1] || '';
      ren.disabled = false; go.disabled = false; vis.disabled = false; copyBtn.disabled = false;
      vis.textContent = rObj?.private ? 'Make Public' : 'Make Private';
      copyBtn.textContent = 'Copy git clone command';
      err.textContent = '';
      drActions.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
    sel.onclick = (e) => { const o = e.target.closest('.dr-opt'); if (o) choose(o); };
    sel.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { const o = e.target.closest('.dr-opt'); if (o) { e.preventDefault(); choose(o); } } };
    copyBtn.onclick = () => {
      if (!pick) return;
      navigator.clipboard?.writeText(`git clone https://github.com/${pick}.git`);
      copyBtn.textContent = 'Copied ✓';
      setTimeout(() => { copyBtn.textContent = 'Copy git clone command'; }, 1500);
    };
    vis.onclick = async () => {
      if (!pick) return;
      const rObj = state.repos.find((x) => x.full_name === pick);
      if (!rObj) return;
      vis.disabled = true; vis.textContent = 'Updating...'; err.textContent = '';
      try {
        const updated = await gh(`/repos/${pick}`, { method: 'PATCH', body: JSON.stringify({ private: !rObj.private }) });
        const key = pick.toLowerCase();
        state.repos = state.repos.map((r) => (r.full_name.toLowerCase() === key ? updated : r));
        viewHome();
      } catch (x) { err.textContent = x.message; vis.disabled = false; vis.textContent = rObj.private ? 'Make Public' : 'Make Private'; }
    };
    ren.onclick = async () => {
      const full = pick, name = drName.value.trim();
      if (!full) return;
      if (!/^[A-Za-z0-9._-]{1,100}$/.test(name)) { err.textContent = 'Only letters, numbers, . _ - allowed'; return; }
      if (name === full.split('/')[1]) { err.textContent = 'Enter a different name.'; return; }
      disarm(); ren.disabled = go.disabled = drName.disabled = true; sel.style.pointerEvents = 'none'; ren.textContent = 'Renaming...'; err.textContent = '';
      try {
        const updated = await gh(`/repos/${full}`, { method: 'PATCH', body: JSON.stringify({ name }) });
        const key = full.toLowerCase();
        opened.get(key)?.close(); opened.delete(key);
        state.repos = state.repos.map((r) => (r.full_name.toLowerCase() === key ? updated : r));
        viewHome();
      } catch (x) {
        err.textContent = x.message;
        sel.style.pointerEvents = ''; ren.disabled = go.disabled = drName.disabled = false; ren.textContent = 'Rename repo';
      }
    };
    drName.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); ren.click(); } };
    go.onclick = async () => {
      const full = pick;
      if (!full) return;
      if (!armed) { go.textContent = `Click again to DELETE ${full.split('/')[1]}`; armed = setTimeout(disarm, 5000); return; }
      disarm(); go.disabled = ren.disabled = drName.disabled = true; sel.style.pointerEvents = 'none'; go.textContent = 'Deleting...'; err.textContent = '';
      try {
        await gh(`/repos/${full}`, { method: 'DELETE' });
        const key = full.toLowerCase();
        opened.get(key)?.close(); opened.delete(key);
        state.repos = state.repos.filter((r) => r.full_name.toLowerCase() !== key);
        viewHome();
      } catch (x) {
        err.textContent = /403|404/.test(x.message) ? `${x.message} — token requires delete_repo scope` : x.message;
        sel.style.pointerEvents = ''; go.disabled = ren.disabled = drName.disabled = false; go.textContent = 'Delete repo';
      }
    };
  }
  // rời khỏi repo collaborator
  { const lvSel = el.querySelector('#lv-sel'), lvGo = el.querySelector('#lv-go'), lvErr = el.querySelector('#lv-err');
    if (lvSel && lvGo) {
      let lvPick = '', lvArmed = null;
      const lvDisarm = () => { clearTimeout(lvArmed); lvArmed = null; lvGo.textContent = 'Leave repo'; };
      const lvChoose = (o) => {
        lvPick = o.dataset.v;
        lvSel.querySelectorAll('.dr-opt').forEach((x) => x.classList.toggle('on', x === o));
        lvDisarm(); lvGo.disabled = false; lvErr.textContent = '';
      };
      lvSel.onclick = (e) => { const o = e.target.closest('.dr-opt'); if (o) lvChoose(o); };
      lvGo.onclick = async () => {
        if (!lvPick) return;
        if (!lvArmed) { lvGo.textContent = `Click again to LEAVE ${lvPick.split('/')[1]}`; lvArmed = setTimeout(lvDisarm, 5000); return; }
        lvDisarm(); lvGo.disabled = true; lvGo.textContent = 'Leaving...'; lvErr.textContent = '';
        try {
          await gh(`/repos/${lvPick}/collaborators/${encodeURIComponent(state.user.login)}`, { method: 'DELETE' });
          const key = lvPick.toLowerCase();
          opened.get(key)?.close(); opened.delete(key);
          state.repos = state.repos.filter((r) => r.full_name.toLowerCase() !== key);
          viewHome();
        } catch (x) { lvErr.textContent = x.message; lvGo.disabled = false; lvGo.textContent = 'Leave repo'; }
      };
    }
  }
  // bản đồ repo 2D kiểu mạch điện: HINO ở giữa, dây trục ngang rẽ ra hai thanh dọc, mỗi repo một nhánh ngang có xung sáng chạy
  listEl = document.createElement('div');
  listEl.className = 'repo-list';
  const stageEl = document.createElement('div');
  stageEl.className = 'repo-stage';
  listEl.appendChild(stageEl);
  document.body.appendChild(listEl);
  linksEl = document.createElement('button'); // vùng bấm phủ lên HINO: mở/đóng menu chức năng
  linksEl.className = 'hino-hit';
  linksEl.setAttribute('aria-label', 'HINO Menu');
  linksEl.onclick = () => setMenu(el.style.display === 'none');
  document.body.appendChild(linksEl);
  // đồng bộ zoom & pan 1:1 giữa lõi 3D HINO và toàn bộ bản đồ repo 2D (dây mạch + thẻ repo + vùng bấm HINO)
  let lastHomeZ = 1, lastHomeTx = 0, lastHomeTy = 0, lastHomeTf = '';
  universe.onHomeZoom = (z, tx = 0, ty = 0) => {
    if (!listEl || (Math.abs(z - lastHomeZ) < 0.0005 && Math.abs(tx - lastHomeTx) < 0.1 && Math.abs(ty - lastHomeTy) < 0.1)) return;
    lastHomeZ = z; lastHomeTx = tx; lastHomeTy = ty;
    lastHomeTf = Math.abs(z - 1) < 0.001 && Math.abs(tx) < 0.2 && Math.abs(ty) < 0.2
      ? ''
      : `translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px) scale(${z.toFixed(4)})`;
    stageEl.style.transform = lastHomeTf;
    if (linksEl) linksEl.style.transform = lastHomeTf;
  };
  const openPop = () => el.querySelector('.ai-pop:not([hidden])');
  // thanh tìm kiếm độc lập bên ngoài HINO: mở khi bấm icon tìm kiếm trong menu HINO
  const extSearch = document.createElement('div');
  extSearch.className = 'holo ext-search';
  extSearch.hidden = !state.q;
  extSearch.innerHTML = `<span class="ext-ico">&gt;</span><input id="q" placeholder="SEARCH PROJECT_" spellcheck="false" autocomplete="off" value="${esc(state.q)}" /><span class="ext-cnt"></span><button type="button" id="q-close" title="Close search (Esc)">×</button>`;
  document.body.appendChild(extSearch);
  hud.push({ element: extSearch });
  const qi = extSearch.querySelector('#q');
  const qCnt = extSearch.querySelector('.ext-cnt');
  const qClose = extSearch.querySelector('#q-close');

  const closeSearch = () => {
    extSearch.hidden = true;
    state.q = '';
    qi.value = '';
    applyFilter();
  };
  const openSearch = () => {
    setMenu(false);
    extSearch.hidden = false;
    applyFilter();
    setTimeout(() => qi.focus(), 0);
  };
  el.querySelector('#search-open').onclick = openSearch;
  qClose.onclick = closeSearch;

  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    if (!extSearch.hidden) { closeSearch(); return; }
    const p = openPop();
    if (p) p.hidden = true; else setMenu(false);
  };
  const onDown = (e) => {
    if (el.style.display === 'none' || el.contains(e.target) || e.target === linksEl || extSearch.contains(e.target)) return;
    const p = openPop();
    if (p) p.hidden = true; else setMenu(false);
  };
  addEventListener('keydown', onKey);
  addEventListener('pointerdown', onDown);
  const filtered = () => { const s = state.q.trim().toLowerCase(); return state.repos.filter((r) => !s || (r.name + ' ' + (r.description || '')).toLowerCase().includes(s)); };
  const renderList = (intro = false) => { // intro: hiệu ứng mọi thứ từ HINO xuất ra (chỉ lần đầu vào trang chủ)
    if (!listEl) return;
    const rs = state.repos; // luôn dựng đủ; tìm kiếm chỉ ẩn các nhánh không khớp (applyFilter)
    if (!rs.length) { stageEl.innerHTML = '<p class="muted" style="text-align:center;margin-top:30vh">No matching repositories.</p>'; return; }
    // tỏa tròn quanh HINO (lộn xộn tự nhiên) nhưng item nhỏ + vòng rộng + tự đẩy ra xa nhau cho tới khi không chữ nào đè nhau
    const VW = listEl.clientWidth || innerWidth, VH = Math.max(300, innerHeight), n = rs.length;
    const S = Math.max(1, Math.sqrt(n / 20), Math.sqrt((n * 26000) / (VW * VH))); // nhiều repo → mở rộng không gian (cuộn/kéo được) thay vì nhồi vào một màn hình
    const W = Math.round(VW * S), H = Math.round(VH * S), cx = W / 2, hubY = (innerHeight / 2) * S;
    universe.setCoreScale(1 / S);
    const coreR0 = Math.max(24, universe.coreRadiusPx() * 3.4);
    const lw = Math.max(100, Math.min(150, W / 2 - 150)), bh = 28, K = 8;
    const rxO = Math.max(140, Math.min(W / 2 - lw - 22, 760 * S)), ryT = Math.max(80, hubY - 34 - bh), ryB = Math.max(80, H - hubY - 30 - bh);
    const R = n <= 10 ? 1 : Math.min(6, Math.ceil(n / 16)), fs_ = Array.from({ length: R }, (_, i) => (R === 1 ? 1 : 0.32 + (0.68 * i) / (R - 1)));
    const tot = fs_.reduce((p, c) => p + c, 0), quota = fs_.map((f) => (f / tot) * n), got = fs_.map(() => 0);
    const items = rs.map((r, idx) => {
      let ri = 0, best = -1e9;
      fs_.forEach((_, i) => { const sc = (quota[i] - got[i]) / quota[i]; if (sc > best) { best = sc; ri = i; } });
      got[ri]++;
      const nm = r.name.length * 10 + 6, meta = ((r.language || 'repo') + (r.private ? ' · PRIVATE' : '') + ' · ' + ago(r.pushed_at)).length * 6.2;
      return { r, idx, ri, f: fs_[ri], ew: Math.min(lw, Math.max(nm, meta)), th: 0 };
    });
    fs_.forEach((f, ri) => { const g = items.filter((o) => o.ri === ri); g.forEach((o, k) => { o.th = -Math.PI / 2 + ((k + (ri % 2) * 0.5) / g.length) * Math.PI * 2; }); });
    const geo = (o) => {
      const c = Math.cos(o.th), s = Math.sin(o.th), x = cx + c * rxO * o.f, y = hubY + s * (s < 0 ? ryT : ryB) * o.f;
      const side = c > 0.25 ? 1 : c < -0.25 ? -1 : 0;
      const L = side > 0 ? x + 12 : side < 0 ? x - 12 - o.ew : x - o.ew / 2, T = side ? y - bh / 2 : s < 0 ? y - 8 - bh : y + 8;
      o.x = x; o.y = y; o.side = side; o.L = L; o.T = T;
      o.box = [Math.min(x - 9, L) - 3, Math.min(y - 9, T) - 2, Math.max(x + 9, L + o.ew) + 3, Math.max(y + 9, T + bh) + 2];
    };
    const hit = (p, q) => p.box[0] < q.box[2] && q.box[0] < p.box[2] && p.box[1] < q.box[3] && q.box[1] < p.box[3];
    for (let it = 0; it < 400; it++) {
      items.forEach(geo);
      let moved = false;
      for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
        const p = items[i], q = items[j];
        if (!hit(p, q)) continue;
        moved = true;
        const ax = (p.box[0] + p.box[2]) / 2 - (q.box[0] + q.box[2]) / 2, ay = (p.box[1] + p.box[3]) / 2 - (q.box[1] + q.box[3]) / 2;
        [[p, 1], [q, -1]].forEach(([o, sg]) => {
          const tx = -Math.sin(o.th) * rxO * o.f, ty = Math.cos(o.th) * (Math.sin(o.th) < 0 ? ryT : ryB) * o.f;
          o.th += 0.012 * (tx * ax * sg + ty * ay * sg >= 0 ? 1 : -1);
        });
      }
      if (!moved) break;
    }
    items.forEach(geo);
    let svg = '', nodes = '';
    items.forEach((o) => {
      const { r, idx, x, y } = o, dir = x >= cx ? 1 : -1;
      // dây mạch điện góc vuông 90°: ngang ra khỏi lõi → dọc → ngang vào nút
      const ringR = coreR0 * S * 0.95, lim = ringR * 0.42, sx = cx + dir * ringR * 0.866, sy = hubY + Math.max(-lim, Math.min(lim, (y - hubY) * 0.12));
      const xm = sx + (x - sx) * (0.3 + ((idx * 7) % 5) * 0.1), vy = Math.sign(y - sy) || 1, hx = Math.sign(x - xm) || dir;
      const d = Math.abs(y - sy) < 2 * K || Math.abs(x - sx) < 4 * K ? `M${sx},${sy}H${x}V${y}` : `M${sx},${sy}H${xm - dir * K}L${xm},${sy + vy * K}V${y - vy * K}L${xm + hx * K},${y}H${x}`;
      const td = (0.15 + (idx % 12) * 0.04 + (1 - o.f) * 0.4).toFixed(2);
      svg += `<g data-i="${idx}"><path class="lk-base" pathLength="1" style="--d:${td}s" d="${d}"/><path class="lk-pulse" style="--d:${td}s;${intro ? '' : `animation-delay:${-((idx * 0.41) % 3).toFixed(2)}s`}" d="${d}"/><g class="lk-node" data-i="${idx}" data-r="${esc(r.full_name)}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(.8)"><circle r="16" fill="transparent"/><polygon class="lk-dot" points="0,-9 8,-4.5 8,4.5 0,9 -8,4.5 -8,-4.5"/><rect class="lk-core" x="-3" y="-3" width="6" height="6"/></g></g>`;
      const bw = o.ew + 6, bl = o.side > 0 ? o.L : o.side < 0 ? o.L + o.ew - bw : o.L + o.ew / 2 - bw / 2;
      nodes += `<button class="repo-card" data-i="${idx}" data-r="${esc(r.full_name)}" style="--dx:${(cx - (bl + bw / 2)).toFixed(0)}px;--dy:${(hubY - (o.T + bh / 2)).toFixed(0)}px;--d:${(Number(td) + 0.45).toFixed(2)}s;left:${bl.toFixed(0)}px;top:${o.T.toFixed(0)}px;width:${bw}px;height:${bh}px;text-align:${o.side > 0 ? 'left' : o.side < 0 ? 'right' : 'center'}"><b>${esc(r.name)}</b><span class="rc-meta">${esc((r.language || 'repo').toUpperCase())}${r.private ? ' · PRIVATE' : ''} · ${esc(ago(r.pushed_at))}</span></button>`;
    });
    { const R = coreR0 * S * 0.95, pts = [0, 1, 2, 3, 4, 5].map((k) => `${(cx + R * Math.cos(Math.PI / 6 + (k * Math.PI) / 3)).toFixed(1)},${(hubY + R * Math.sin(Math.PI / 6 + (k * Math.PI) / 3)).toFixed(1)}`).join(' ');
      svg += `<polygon class="lk-corering" points="${pts}"/>`; } // vỏ lục giác ôm HINO: mọi dây bắt đầu từ mép vỏ này
    svg += `<rect class="lk-hub" x="${cx - 4}" y="${hubY - 4}" width="8" height="8"/>`;
    { const hx = [0, 1, 2, 3, 4, 5].map((k) => `${(cx + 6 * Math.cos(Math.PI / 6 + (k * Math.PI) / 3)).toFixed(2)},${(hubY + 6 * Math.sin(Math.PI / 6 + (k * Math.PI) / 3)).toFixed(2)}`).join(' ');
      svg += `<polygon class="lk-ring" points="${hx}"/><polygon class="lk-ring r2" points="${hx}"/>`; } // xung lan toả hình lục giác (cùng dạng vỏ HINO)
    stageEl.innerHTML = `<div class="repo-map${intro ? ' intro' : ''}${n > 40 ? ' dense' : ''}" style="width:${W}px;height:${H}px;--z:${(1 / S).toFixed(3)};transform:scale(${(1 / S).toFixed(4)});transform-origin:0 0"><svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${svg}</svg>${nodes}</div>`;
    cancelTyping();
    if (intro) listEl.querySelectorAll('.repo-card').forEach((b) => { // tên rồi tới dòng thông tin được viết ra lần lượt sau khi thẻ bay tới nơi
      const d0 = (parseFloat(b.style.getPropertyValue('--d')) + 0.55) * 1000;
      const end = typeText(b.querySelector('b'), d0, 34);
      typeText(b.querySelector('.rc-meta'), end, 16);
    });
    listEl.querySelectorAll('.lk-node').forEach((nd) => { // bấm vào nút lục giác cũng mở repo
      nd.onclick = () => { const r = state.repos.find((x) => x.full_name === nd.dataset.r); if (r) openRepo(r, new THREE.Vector3(), true); };
      nd.onpointerenter = () => nd.parentNode?.classList?.add('hot');
      nd.onpointerleave = () => nd.parentNode?.classList?.remove('hot');
    });
    listEl.querySelectorAll('.repo-card').forEach((b) => {
      b.onclick = () => { const r = state.repos.find((x) => x.full_name === b.dataset.r); if (r) openRepo(r, new THREE.Vector3(), true); };
      const g = () => listEl?.querySelector(`g[data-i="${b.dataset.i}"]`);
      b.onpointerenter = () => g()?.classList.add('hot');
      b.onpointerleave = () => g()?.classList.remove('hot');
    });
    listEl.style.pointerEvents = 'none';
    universe.setCoreScale(1 / S);
    const coreR = Math.max(36, universe.coreRadiusPx() * 3.4); // bán kính HINO trên màn hình
    el.style.setProperty('--cr', coreR + 'px');
    extSearch.style.setProperty('--cr', coreR + 'px');
    linksEl.style.cssText = `left:${innerWidth / 2 - coreR}px;top:${innerHeight / 2 - coreR}px;width:${2 * coreR}px;height:${2 * coreR}px`;
    if (lastHomeTf) linksEl.style.transform = lastHomeTf;
    // Đánh dấu các repo đang có bản nháp chưa push trong IndexedDB
    getDraftSummaryByRepo().then((summary) => {
      if (!listEl || !summary.size) return;
      listEl.querySelectorAll('.repo-card').forEach((b) => {
        const cnt = summary.get(String(b.dataset.r || '').toLowerCase());
        if (!cnt) return;
        b.classList.add('has-draft');
        const meta = b.querySelector('.rc-meta');
        if (meta && !meta.textContent.includes('UNPUSHED')) meta.textContent += ` · ${cnt} UNPUSHED`;
      });
    }).catch(() => {});
    // nhiều repo → thu nhỏ cả không gian lẫn HINO cho gọn trong khung hình
  };
  renderList(true);
  const onResize = () => renderList();
  addEventListener('resize', onResize);
  linkCleanup = () => { universe.onHomeZoom = null; removeEventListener('resize', onResize); removeEventListener('keydown', onKey); removeEventListener('pointerdown', onDown); };
  // lọc trực tiếp bản đồ repo bên ngoài HINO theo từ khoá trong thanh tìm kiếm
  const applyFilter = () => {
    const q = state.q.trim().toLowerCase();
    const matched = filtered();
    const ok = new Set(matched.map((r) => r.full_name));
    listEl.querySelectorAll('.repo-card').forEach((b) => b.classList.toggle('gone', !!q && !ok.has(b.dataset.r)));
    listEl.querySelectorAll('g[data-i]').forEach((g) => { const nd = g.querySelector('.lk-node'); g.classList.toggle('gone', !!q && !ok.has(nd?.dataset.r)); });
    qCnt.textContent = q ? `${matched.length}/${state.repos.length}` : '';
    qi.size = Math.max(12, state.q.length + 1);
    document.body.classList.toggle('searching', !extSearch.hidden);
  };
  qi.oninput = () => { state.q = qi.value; applyFilter(); };
  qi.onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    const r = filtered()[0];
    if (r) { closeSearch(); openRepo(r, new THREE.Vector3(), true); }
  };
  menuReset = () => {};
  applyFilter();
  el.querySelector('#out').onclick = () => {
    localStorage.removeItem(KEY);
    sessionStorage.removeItem(KEY);
    state.token = '';
    state.user = null;
    clearAiKeys();
    setVaultContext({ gh: null, repo: null });
    viewLogin();
  };
}

// ----- nhiều dự án mở cùng lúc + định tuyến bằng đường dẫn thật: /<dự án> (hoặc /<chủ>/<dự án> nếu không phải của bạn) -----
const BASE = import.meta.env.BASE_URL; // thư mục gốc nơi app được phục vụ (vd. /hino-git/)
const opened = new Map(); // full_name (chữ thường) -> handle không gian làm việc
let active = null;
const pathFor = (full) => { const [owner, name] = full.split('/'); return owner.toLowerCase() === state.user?.login.toLowerCase() ? name : full; };
const goTo = (rel) => history.pushState(null, '', BASE + rel);
const clearPath = () => { if (location.pathname !== BASE) goTo(''); document.title = 'HINO Git'; };
function openRepo(r, pos, push) {
  const key = r.full_name.toLowerCase();
  clearHud();
  placeChip(null, false); // trong dự án: ẩn nút Điều khiển tay + AI
  document.title = `${r.name} · HINO Git`;
  if (push && location.pathname !== BASE + pathFor(r.full_name)) goTo(pathFor(r.full_name));
  if (active && active !== key) opened.get(active)?.deactivate();
  const h = opened.get(key);
  if (h) h.activate();
  else {
    opened.set(key, openWorkspace(universe, pos, r, gh, {
      onBack: () => { active = null; viewHome(); clearPath(); },
      onActivate: () => openRepo(r, pos, true),
      onClose: () => { opened.delete(key); active = null; viewHome(); clearPath(); },
    }));
  }
  active = key;
}
function route() {
  if (!state.user) return;
  const rel = decodeURIComponent(location.pathname.slice(BASE.length)).replace(/\/+$/, '');
  const m = rel.match(/^([^/]+)(?:\/([^/]+))?$/);
  if (m) {
    const full = m[2] ? `${m[1]}/${m[2]}` : `${state.user.login}/${m[1]}`;
    const key = full.toLowerCase();
    if (active === key) return;
    const r = state.repos.find((x) => x.full_name.toLowerCase() === key);
    if (r) openRepo(r, universe.positionOf(r.full_name), false);
    else gh(`/repos/${full}`).then((repo) => openRepo(repo, universe.positionOf(repo.full_name), false)).catch((e) => {
      state.error = e.message;
      history.replaceState(null, '', BASE);
      viewHome();
    });
  } else {
    if (rel) history.replaceState(null, '', BASE);
    if (active) { opened.get(active)?.deactivate(); active = null; viewHome(); }
  }
}
addEventListener('popstate', route);
// link cũ dạng #/chủ/dự-án -> đổi sang đường dẫn mới
{ const m = location.hash.match(/^#\/([^/]+)\/([^/]+)\/?$/); if (m) history.replaceState(null, '', BASE + m[2]); }

async function start() {
  try {
    await loadAll();
    localStorage.setItem(KEY, state.token); // nhớ token trong trình duyệt: lần sau vào thẳng, không hỏi lại mật khẩu
  } catch (e) {
    state.error = e.message;
    // chỉ xoá token đã lưu khi GitHub báo 401 (token sai/hết hạn); lỗi mạng/tạm thời thì giữ nguyên để F5 vào lại được ngay
    if (/^401\b/.test(e.message)) {
      state.token = '';
      localStorage.removeItem(KEY); sessionStorage.removeItem(KEY);
    }
    viewLogin();
    return;
  }
  checkRemoteVaultSync(); // kiểm tra nền xem Git có bản keys.enc.json mới hơn không
  viewHome();
  route(); // mở thẳng dự án nếu URL có /owner/repo
}

universe = initUniverse();
universe.onPick = (r, pos) => openRepo(r, pos, true);
initHandControl(universe);
// có keys.enc.json => luôn hỏi mật khẩu (bỏ token cũ lưu trong trình duyệt); không có => nhập token như trước
initAutoScroll();
initCaret();
loadVault(BASE).then((v) => {
  vault = v;
  // có keys.enc.json mà chưa có token đã lưu thì hỏi mật khẩu; đã lưu rồi thì vào thẳng
  state.token ? start() : viewLogin();
});
