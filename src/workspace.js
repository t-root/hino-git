// Không gian làm việc một dự án: cây file đầy đủ | xem/sửa code | agent AI (HINO)
import { mountAgent } from './chat.js';
import { uiAlert, uiConfirm, uiPrompt } from './modal.js';
import { KEEP_FILE, isKeepFile, encPath, normalizeRepoPath, ancestorKeepPaths } from './gitkeep.js';
import { loadDrafts, putDraft, deleteDraft, clearDrafts, gitBlobSha, saveLocalHead } from './drafts.js';
import { highlightCode } from './diff.js';
import { openPushReviewModal, openHistoryModal, openGlobalSearchModal, openHubModal, openQuickOpenModal, openMoveModal, openUploadModal } from './gitpanels.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const b64enc = (s) => btoa(unescape(encodeURIComponent(s)));
const b64dec = (s) => decodeURIComponent(escape(atob(s.replace(/\n/g, ''))));
const ICO_UPLOAD = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true"><path d="M12 15V4"/><path d="M6.5 9.5L12 4l5.5 5.5"/><path d="M4 16v4h16v-4"/></svg>';
const ICO_DOWNLOAD = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true"><path d="M12 4v11"/><path d="M6.5 10.5L12 16l5.5-5.5"/><path d="M4 16v4h16v-4"/></svg>';

// panel holo trong không gian 3D: thanh tiêu đề (bấm vào thanh tiêu đề để camera bay tới nhìn rõ 1:1) + thân
let holoIdx = 0;
function holo(title, w, h, node) {
  const el = document.createElement('div');
  el.className = 'holo pn-in'; // hiện dần từng panel, từ trên xuống
  el.style.setProperty('--pd', `${0.15 + holoIdx++ * 0.35}s`);
  el.style.width = `${w}px`; el.style.height = `${h}px`;
  el.innerHTML = `<div class="holo-bar"><span>${esc(title)}</span></div><div class="holo-body"></div>`;
  el.querySelector('.holo-body').appendChild(node);
  return el;
}

// u: vũ trụ 3D, pos: vị trí dự án trong không gian. Mọi thứ là panel 3D quanh dự án, kéo chuột để xoay quanh, cuộn để lại gần/ra xa.
export function openWorkspace(u, pos, repo, gh, hooks) {
  holoIdx = 0;
  let rp = `/repos/${repo.full_name}`;
  let repoKey = repo.full_name;
  const main = repo.default_branch;
  const st = { files: [], remoteFiles: [], shas: {}, drafts: new Map(), status: new Map(), open: [], active: null, open_dirs: new Set(['']), shut: new Set(), all: false, multi: true, filter: '', truncated: false, branch: main, pr: '' };

  const host = document.createElement('div');
  host.innerHTML = `
    <header class="ws-head">
      <button id="ws-back">Projects</button>
      <button id="ws-openall" title="Open all visible files in the tree (up to 12)">Open all</button>

      <h1>${esc(repo.full_name)}</h1><div class="ws-br-wrap"><button type="button" id="ws-branch" class="ws-br" title="Switch working branch"></button><div id="ws-branch-menu" class="ws-br-menu" hidden></div></div><button id="ws-main" style="display:none">main</button>
      <span id="ws-run" class="muted"></span><span id="ws-pr"></span>
      <span class="grow"></span>
    </header>
    <aside class="ws-tree"><div class="ws-tools"><input id="ws-filter" placeholder="Filter files..." /><button type="button" id="ws-new-file" class="ws-act" title="New file (staged in IndexedDB)">+F</button><button type="button" id="ws-new-dir" class="ws-act" title="New folder (staged in IndexedDB)">+D</button><button type="button" id="ws-upload" class="ws-act" title="Upload files or folder from computer" aria-label="Upload">${ICO_UPLOAD}</button><input type="file" id="ws-upload-in" multiple hidden /><input type="file" id="ws-upload-dir" webkitdirectory multiple hidden /></div><div class="ws-quick"><button type="button" id="ws-search" title="Search in files (Ctrl+Shift+F)">Search</button><button type="button" id="ws-history" title="Commit history & restore">History</button><button type="button" id="ws-hub" title="Pull Requests, Issues & Actions">Hub</button><button type="button" id="ws-sync" title="Sync / Pull latest from GitHub">Sync</button></div><div id="ws-pushbar" class="ws-pushbar" hidden><span id="ws-pending" class="muted grow"></span><button type="button" id="ws-discard" title="Discard all unpushed local changes">Discard</button><button type="button" id="ws-push" class="primary">Push</button></div><div id="ws-files" class="files"></div><div id="ws-wire-hub" class="ws-wire-hub" hidden></div><div id="ws-agent" class="ws-agent"></div><svg class="ws-link"><path class="lk-base" id="ws-link-b"/><path class="lk-pulse" id="ws-link-p"/></svg></aside>
    <section class="ws-edit">
      <div id="ws-tabs" class="tabs"></div>
      <div id="ws-bar" class="bar"></div>
      <div id="ws-code" class="codewrap"><div class="empty"></div></div>
    </section>`;
  const S = 0.03; // 1px = 0.03 đơn vị thế giới
  const sp = u.openSpace([62, 33], [0, 0, 0]); // không gian riêng của dự án (vũ trụ ẩn đi): cây thư mục | code | HINO
  const els = [];
  // thả khung ra: nếu đè lên khung khác (kể cả danh sách file) thì tự trượt sang chỗ trống gần nhất, không chồng nhau
  const GAPW = 1.2;
  function settle(o) {
    const half = (p) => ({ w: (p.element.offsetWidth * p.scale.x) / 2, h: (p.element.offsetHeight * p.scale.y) / 2 });
    const all = [...filePanels.values()].map((f) => f.o).concat([filesPanel]);
    const to = o.position.clone(), a = half(o);
    for (let it = 0; it < 12; it++) {
      let moved = false;
      for (const q of all) {
        if (q === o) continue;
        const b = half(q);
        const dx = to.x - q.position.x, dy = to.y - q.position.y;
        const ox = a.w + b.w + GAPW - Math.abs(dx), oy = a.h + b.h + GAPW - Math.abs(dy);
        if (ox > 0 && oy > 0) { // chồng nhau: đẩy ra theo hướng ít phải dời nhất
          if (ox < oy) to.x += (dx >= 0 ? 1 : -1) * ox; else to.y += (dy >= 0 ? 1 : -1) * oy;
          moved = true;
        }
      }
      if (!moved) break;
    }
    const from = o.position.clone(), t0 = performance.now();
    const step = () => { // trượt mượt
      const k = Math.min(1, (performance.now() - t0) / 220), e = 1 - (1 - k) ** 3;
      o.position.x = from.x + (to.x - from.x) * e; o.position.y = from.y + (to.y - from.y) * e;
      if (k < 1) requestAnimationFrame(step);
    };
    if (Math.abs(to.x - from.x) + Math.abs(to.y - from.y) > 0.01) requestAnimationFrame(step);
  }
  const mkPanel = (title, w, h, node, opts) => {
    const el = holo(title, w, h, node);
    els.push(el);
    const o = sp.addPanel(el, { scale: S, ...opts });
    u.makeDraggable(o, el.querySelector('.holo-bar'), null, () => settle(o));
    // panel của dự án chưa active: bấm vào đâu cũng bay tới dự án đó
    el.addEventListener('click', (e) => { if (!sp.isActive()) { e.preventDefault(); e.stopPropagation(); hooks.onActivate(); } }, true);
    return o;
  };
  // HINO nằm ngay trong panel FILES (dưới cây thư mục), có đường nối trực tiếp tới file đang thao tác
  host.querySelector('.ws-tree').prepend(host.querySelector('.ws-head')); // thanh dự án + danh sách file + HINO là MỘT khối
  const filesPanel = mkPanel('PROJECT · FILES · H.I.N.O', 480, 920, host.querySelector('.ws-tree'), { pos: [-30, 0, 0.6] });
  const $ = (sel) => els.map((e) => e.querySelector(sel)).find(Boolean);
  filesPanel.element.querySelector('.holo-bar').insertAdjacentHTML('beforeend', '<b class="grow"></b><b id="ws-close" data-x style="cursor:pointer;padding:0 4px" title="Close">×</b>'); // nút đóng: dấu ✕ ở góc phải thanh tiêu đề khung
  let closed = false;
  const onHotkeys = (e) => {
    if (!sp.isActive() || !(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === 'p' && !e.shiftKey) { e.preventDefault(); openQuickOpen(); }
    else if (k === 'f' && e.shiftKey) { e.preventDefault(); openSearch(); }
    else if (k === 's' && !e.shiftKey) { e.preventDefault(); if (visiblePendingCount() > 0) pushAll(); }
  };
  window.addEventListener('keydown', onHotkeys);
  const close = () => { if (closed) return; closed = true; window.removeEventListener('keydown', onHotkeys); window.removeEventListener('pointermove', onHover); window.removeEventListener('pointerdown', closeBrMenu); window.removeEventListener('resize', refitView); window.removeEventListener('hc-back', leave); sp.close(); };
  const leave = () => { if (!sp.isActive()) return; sp.deactivate(); hooks.onBack(); };
  window.addEventListener('hc-back', leave);
  $('#ws-back').onclick = leave;
  $('#ws-close').onclick = () => { close(); hooks.onClose(); };
  st.branches = [main];
  const brBtn = $('#ws-branch'), brMenu = $('#ws-branch-menu');
  function renderBranch() {
    const on = st.branch !== main;
    const list = st.branches.includes(st.branch) ? st.branches : [st.branch, ...st.branches];
    brBtn.textContent = st.branch;
    brBtn.classList.toggle('agentb', on);
    brMenu.innerHTML = list.map((b) => `
      <div class="ws-br-opt${b === st.branch ? ' on' : ''}" data-b="${esc(b)}">
        <span class="grow">${esc(b)}</span>
        ${b !== main ? `<button type="button" class="ws-br-del" data-db="${esc(b)}" title="Delete branch ${esc(b)}">×</button>` : ''}
      </div>`).join('') + '<button type="button" class="ws-br-new" id="ws-br-new">+ New branch</button>';
    brMenu.querySelectorAll('.ws-br-opt').forEach((el) => {
      el.onclick = () => { brMenu.hidden = true; switchBranch(el.dataset.b); };
    });
    brMenu.querySelectorAll('[data-db]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const b = btn.dataset.db;
        brMenu.hidden = true;
        const ok = await uiConfirm('Delete Branch', `Delete branch "${b}" on GitHub?`, 'Delete');
        if (!ok) return;
        try {
          await gh(`${rp}/git/refs/heads/${encPath(b)}`, { method: 'DELETE' });
          st.branches = st.branches.filter((x) => x !== b);
          if (st.branch === b) switchBranch(main);
          else renderBranch();
        } catch (err) { await uiAlert('Delete Branch Failed', err.message); }
      };
    });
    const newBr = brMenu.querySelector('#ws-br-new');
    if (newBr) newBr.onclick = async (e) => {
      e.stopPropagation();
      brMenu.hidden = true;
      const name = await uiPrompt({ title: 'New Branch', message: `Create new branch from "${st.branch}":`, placeholder: 'feature/my-branch' });
      const clean = String(name || '').trim().replace(/\s+/g, '-');
      if (!clean) return;
      try {
        const ref = await gh(`${rp}/git/ref/heads/${encPath(st.branch)}`);
        await gh(`${rp}/git/refs`, { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${clean}`, sha: ref.object.sha }) });
        if (!st.branches.includes(clean)) st.branches.push(clean);
        switchBranch(clean);
      } catch (err) { await uiAlert('Create Branch Failed', err.message); }
    };
    $('#ws-main').style.display = 'none';
    $('#ws-pr').innerHTML = st.pr ? `<a target="_blank" rel="noopener" href="${esc(st.pr)}">Pull Request</a>` : '';
  }
  brBtn.onclick = (e) => { e.stopPropagation(); brMenu.hidden = !brMenu.hidden; if (!brMenu.hidden) loadBranches(); };
  const closeBrMenu = (e) => { if (!brMenu.hidden && !brBtn.parentElement.contains(e.target)) brMenu.hidden = true; };
  window.addEventListener('pointerdown', closeBrMenu);
  async function loadBranches() {
    try {
      const bs = await gh(`${rp}/branches?per_page=100`);
      st.branches = bs.map((b) => b.name);
      if (!st.branches.includes(main) && st.branches.length) st.branches.unshift(main);
      renderBranch();
    } catch { /* giữ danh sách hiện có */ }
  }
  let agent = null;
  function switchBranch(name, { fromAgent = false } = {}) {
    if (!name || name === st.branch) { agent?.onBranchChange(st.branch, fromAgent); return; }
    st.branch = name;
    renderBranch();
    agent?.onBranchChange(name, fromAgent);
    loadTree().then(() => {
      st.open.forEach((t) => reloadFile(t.path));
      for (const f of filePanels.values()) loadPanel(f);
    });
    refreshRun();
  }
  $('#ws-main').onclick = () => switchBranch(main);
  $('#ws-filter').oninput = (e) => { st.filter = e.target.value.toLowerCase(); renderTree(); };

  // ---------- mô phỏng repo local (IndexedDB working tree) vs repo remote (GitHub HEAD tree) ----------
  function recomputeGitStatus() {
    const map = new Map();
    const cleanPaths = [];
    for (const [p, d] of st.drafts) {
      const remoteSha = st.shas[p] || '';
      if (d.op === 'delete') {
        if (!remoteSha) { cleanPaths.push(p); continue; }
        map.set(p, { code: 'D', localSha: '', remoteSha, draft: d });
        continue;
      }
      if (d.op === 'upsert') {
        if (remoteSha && d.localSha && d.localSha === remoteSha) {
          // Nội dung local khớp từng byte với SHA trên GitHub => không còn thay đổi, tự dọn khỏi working tree
          cleanPaths.push(p);
          continue;
        }
        map.set(p, { code: remoteSha ? 'M' : 'A', localSha: d.localSha || '', remoteSha, draft: d });
      }
    }
    for (const p of cleanPaths) {
      st.drafts.delete(p);
      deleteDraft(repoKey, st.branch, p).catch(() => {});
    }
    st.status = map;
  }

  function rebuildFiles() {
    recomputeGitStatus();
    const byPath = new Map();
    for (const f of st.remoteFiles) byPath.set(f.path, f);
    for (const [p, d] of st.drafts) {
      if (d.op === 'delete') byPath.delete(p);
      else if (!byPath.has(p)) byPath.set(p, { path: p, type: 'blob', sha: '' });
    }
    st.files = [...byPath.values()];
  }

  function visiblePendingCount() {
    let n = 0;
    for (const [p, info] of st.status) {
      if (info.code === 'D' && isKeepFile(p)) {
        // Nếu thư mục vẫn còn file khác => chỉ là dọn .gitkeep nội bộ; nếu thư mục không còn gì => người dùng vừa xoá thư mục trống
        const dirPrefix = p.slice(0, -KEEP_FILE.length);
        if (st.files.some((f) => f.path.startsWith(dirPrefix))) continue;
      }
      n++;
    }
    return n;
  }

  const isTabDirty = (tab) => !!(tab && !tab.loading && !tab.error && (st.status.has(tab.path) || tab.localNew || (!tab.binary && tab.text !== tab.orig)));

  let pushing = false;
  function renderPushBar() {
    const bar = $('#ws-pushbar'), lbl = $('#ws-pending'), btn = $('#ws-push'), disc = $('#ws-discard');
    if (!bar) return;
    const n = visiblePendingCount();
    bar.hidden = n === 0 && !pushing;
    if (lbl) lbl.textContent = pushing ? 'Pushing to GitHub...' : `${n} unpushed ${n === 1 ? 'change' : 'changes'}`;
    if (btn) { btn.disabled = pushing || n === 0; btn.textContent = pushing ? 'Pushing...' : `Push (${n})`; }
    if (disc) disc.disabled = pushing || n === 0;
    for (const f of filePanels.values()) {
      const dirty = isTabDirty(f.tab);
      const pb = f.el.querySelector('[data-push]');
      if (pb) { pb.hidden = !dirty; pb.disabled = pushing || !dirty; }
      const rb = f.el.querySelector('[data-revert]');
      if (rb) { rb.hidden = !dirty; rb.disabled = pushing || !dirty; }
    }
    const cb = $('#ws-commit'), rcb = $('#ws-revert');
    if (cb || rcb) {
      const activeTab = st.open.find((t) => t.path === st.active);
      const dirty = isTabDirty(activeTab);
      if (cb) { cb.hidden = !dirty; cb.disabled = pushing || !dirty; }
      if (rcb) { rcb.hidden = !dirty; rcb.disabled = pushing || !dirty; }
    }
  }

  async function stageCleanupAncestorGitkeeps(targetPath) {
    for (const keepPath of ancestorKeepPaths(targetPath)) {
      const inRemote = !!st.shas[keepPath];
      const inDraft = st.drafts.has(keepPath);
      if (!inRemote && inDraft) {
        // Thư mục cha chỉ mới tạo cục bộ (chưa push): xoá luôn .gitkeep khỏi IndexedDB
        st.drafts.delete(keepPath);
        await deleteDraft(repoKey, st.branch, keepPath);
      } else if (inRemote) {
        // Thư mục cha đã có .gitkeep trên GitHub: đánh dấu xoá để dọn chung trong lần Push tới
        const rec = { path: keepPath, op: 'delete', content: '', updatedAt: Date.now() };
        st.drafts.set(keepPath, rec);
        await putDraft(repoKey, st.branch, keepPath, 'delete', '');
      }
    }
  }

  const draftTimers = new Map();
  function scheduleFileDraft(tab) {
    const p = tab.path;
    const keep = tab.localNew || tab.text !== tab.orig;
    if (keep) {
      st.drafts.set(p, { path: p, op: 'upsert', content: tab.text, baseSha: st.shas[p] || '', updatedAt: Date.now() });
    } else {
      st.drafts.delete(p);
    }
    rebuildFiles();
    renderPushBar();
    renderTree();
    clearTimeout(draftTimers.get(p));
    draftTimers.set(p, setTimeout(async () => {
      draftTimers.delete(p);
      if (keep) {
        try {
          const rec = await putDraft(repoKey, st.branch, p, 'upsert', tab.text, '', false, st.shas[p] || '');
          if (st.drafts.has(p)) st.drafts.set(p, rec);
          if (st.headSha) saveLocalHead(repoKey, st.branch, st.headSha).catch(() => {});
          rebuildFiles();
          renderPushBar();
          renderTree();
        } catch { /* bỏ qua */ }
      } else {
        deleteDraft(repoKey, st.branch, p).catch(() => {});
      }
    }, 200));
  }

  // Ghi/staging thay đổi vào repo local (IndexedDB) — dùng chung cho HINO AI và các thao tác workspace
  async function stageLocalWrite(path, content) {
    const p = normalizeRepoPath(path);
    if (!p) throw new Error('Invalid path');
    clearTimeout(draftTimers.get(p));
    draftTimers.delete(p);
    const localSha = await gitBlobSha(content, false);
    const remoteSha = st.shas[p] || '';
    if (remoteSha && localSha === remoteSha) {
      st.drafts.delete(p);
      await deleteDraft(repoKey, st.branch, p);
    } else {
      const rec = await putDraft(repoKey, st.branch, p, 'upsert', content, '', false, remoteSha);
      st.drafts.set(p, rec);
      if (st.headSha) saveLocalHead(repoKey, st.branch, st.headSha).catch(() => {});
      if (!isKeepFile(p)) await stageCleanupAncestorGitkeeps(p);
    }
    const ps = p.split('/');
    for (let i = 1; i < ps.length; i++) st.open_dirs.add(ps.slice(0, i).join('/'));
    rebuildFiles();
    renderPushBar();
    renderTree();
    const fp = filePanels.get(p);
    if (fp && !fp.animating) {
      fp.tab.text = content;
      fp.tab.localNew = !st.shas[p];
      paintPanel(fp);
    }
    const openTab = st.open.find((t) => t.path === p);
    if (openTab) {
      openTab.text = content;
      openTab.localNew = !st.shas[p];
      if (st.active === p) renderCode();
      renderTabs();
    }
    return { path: p, status: st.status.get(p)?.code || 'clean', localSha };
  }

  async function stageLocalMkdir(dirPath) {
    const dir = normalizeRepoPath(dirPath);
    if (!dir) throw new Error('Invalid folder path');
    const keepPath = `${dir}/${KEEP_FILE}`;
    const rec = await putDraft(repoKey, st.branch, keepPath, 'upsert', '', '', false, st.shas[keepPath] || '');
    st.drafts.set(keepPath, rec);
    await stageCleanupAncestorGitkeeps(dir);
    const ps = dir.split('/');
    for (let i = 1; i <= ps.length; i++) st.open_dirs.add(ps.slice(0, i).join('/'));
    rebuildFiles();
    renderPushBar();
    renderTree();
    return dir;
  }

  async function stageLocalDelete(path) {
    const p = normalizeRepoPath(path);
    if (!p) throw new Error('Invalid path');
    clearTimeout(draftTimers.get(p));
    draftTimers.delete(p);
    if (st.shas[p]) {
      const rec = await putDraft(repoKey, st.branch, p, 'delete', '', '', false, st.shas[p]);
      st.drafts.set(p, rec);
    } else {
      st.drafts.delete(p);
      await deleteDraft(repoKey, st.branch, p);
    }
    closeFilePanel(p);
    if (st.open.some((t) => t.path === p)) closeTab(p);
    rebuildFiles();
    renderPushBar();
    renderTree();
    return p;
  }

  async function readLocalFile(path) {
    const p = normalizeRepoPath(path);
    const fp = filePanels.get(p);
    if (fp && !fp.tab.loading && !fp.tab.error && !fp.tab.binary && fp.tab.text !== undefined) {
      return { text: fp.tab.text, sha: st.shas[p] || '', local: st.status.has(p) };
    }
    const d = st.drafts.get(p);
    if (d) {
      if (d.op === 'delete') return { deleted: true };
      if (d.op === 'upsert') {
        if (d.isBase64) return { binary: true };
        if (!d.blobSha) return { text: d.content ?? '', sha: d.localSha || '', local: true };
      }
    }
    const remote = await getRemoteText(p);
    if (remote === null) return { binary: true };
    if (st.shas[p]) return { text: remote, sha: st.shas[p], local: false };
    return null;
  }

  async function createNewFile(prefix = '') {
    const raw = await uiPrompt({
      title: 'New File',
      message: prefix ? `Enter file name or path inside "${prefix}/":` : 'Enter new file path (e.g. src/app.js):',
      placeholder: prefix ? 'index.js' : 'src/app.js',
    });
    if (raw == null) return;
    const path = normalizeRepoPath(prefix ? `${prefix}/${raw}` : raw);
    if (!path) { await uiAlert('Invalid Path', 'File name cannot be empty or contain "..".'); return; }
    if (isKeepFile(path)) { await uiAlert('Reserved File Name', `"${KEEP_FILE}" is an internal Git placeholder for empty folders.`); return; }
    if (st.files.some((f) => f.path === path)) { await uiAlert('File Exists', `File "${path}" already exists on branch ${st.branch}.`); return; }
    if (st.files.some((f) => f.path.startsWith(path + '/'))) { await uiAlert('Folder Conflict', `A folder named "${path}" already exists.`); return; }

    st.drafts.set(path, { path, op: 'upsert', content: '', updatedAt: Date.now() });
    await putDraft(repoKey, st.branch, path, 'upsert', '');
    await stageCleanupAncestorGitkeeps(path);
    const ps = path.split('/');
    for (let i = 1; i < ps.length; i++) st.open_dirs.add(ps.slice(0, i).join('/'));
    rebuildFiles();
    renderPushBar();
    renderTree();
    st.multi ? openFilePanel(path) : openFile(path);
  }

  async function createNewFolder(prefix = '') {
    const raw = await uiPrompt({
      title: 'New Folder',
      message: prefix ? `Enter folder name inside "${prefix}/":` : 'Enter new folder path (e.g. src/components):',
      placeholder: prefix ? 'components' : 'src/components',
    });
    if (raw == null) return;
    const dir = normalizeRepoPath(prefix ? `${prefix}/${raw}` : raw);
    if (!dir) { await uiAlert('Invalid Path', 'Folder name cannot be empty or contain "..".'); return; }
    if (st.files.some((f) => f.path === dir)) { await uiAlert('File Conflict', `A file named "${dir}" already exists.`); return; }
    if (st.files.some((f) => f.path.startsWith(dir + '/'))) { await uiAlert('Folder Exists', `Folder "${dir}" already exists on branch ${st.branch}.`); return; }

    const keepPath = `${dir}/${KEEP_FILE}`;
    st.drafts.set(keepPath, { path: keepPath, op: 'upsert', content: '', updatedAt: Date.now() });
    await putDraft(repoKey, st.branch, keepPath, 'upsert', '');
    await stageCleanupAncestorGitkeeps(dir);
    const ps = dir.split('/');
    for (let i = 1; i < ps.length; i++) st.open_dirs.add(ps.slice(0, i).join('/'));
    rebuildFiles();
    renderPushBar();
    renderTree();
  }

  async function deleteFileItem(path) {
    const isRemote = !!st.shas[path];
    const ok = await uiConfirm(
      'Delete File',
      isRemote ? `Delete "${path}"? Changes are staged in IndexedDB and applied on GitHub when you Push.` : `Delete local draft "${path}"?`,
      'Delete',
    );
    if (!ok) return;
    clearTimeout(draftTimers.get(path));
    draftTimers.delete(path);
    if (isRemote) {
      st.drafts.set(path, { path, op: 'delete', content: '', updatedAt: Date.now() });
      await putDraft(repoKey, st.branch, path, 'delete', '');
    } else {
      st.drafts.delete(path);
      await deleteDraft(repoKey, st.branch, path);
    }
    closeFilePanel(path);
    if (st.open.some((t) => t.path === path)) closeTab(path);
    rebuildFiles();
    renderPushBar();
    renderTree();
  }

  async function deleteFolderItem(dir) {
    const prefix = dir + '/';
    const targets = st.files.map((f) => f.path).filter((p) => p.startsWith(prefix));
    if (!targets.length) return;
    const realCount = targets.filter((p) => !isKeepFile(p)).length;
    const hasRemote = targets.some((p) => !!st.shas[p]);
    const detail = realCount ? ` (${realCount} ${realCount === 1 ? 'file' : 'files'})` : ' (empty folder)';
    const ok = await uiConfirm(
      'Delete Folder',
      hasRemote ? `Delete folder "${dir}"${detail}? Changes are staged in IndexedDB and applied on GitHub when you Push.` : `Delete local draft folder "${dir}"${detail}?`,
      'Delete',
    );
    if (!ok) return;
    for (const p of targets) {
      clearTimeout(draftTimers.get(p));
      draftTimers.delete(p);
      if (st.shas[p]) {
        st.drafts.set(p, { path: p, op: 'delete', content: '', updatedAt: Date.now() });
        await putDraft(repoKey, st.branch, p, 'delete', '');
      } else {
        st.drafts.delete(p);
        await deleteDraft(repoKey, st.branch, p);
      }
      closeFilePanel(p);
      if (st.open.some((t) => t.path === p)) closeTab(p);
    }
    st.open_dirs.delete(dir);
    rebuildFiles();
    renderPushBar();
    renderTree();
  }

  function resolveMoveSource(path) {
    const d = st.drafts.get(path);
    if (d && d.op === 'upsert') return { content: d.content ?? '', blobSha: d.blobSha || '' };
    const fp = filePanels.get(path);
    if (fp && !fp.tab.loading && !fp.tab.error && !fp.tab.binary && fp.tab.text !== undefined && fp.tab.text !== fp.tab.orig) {
      return { content: fp.tab.text, blobSha: '' };
    }
    const sha = st.shas[path];
    if (sha) return { content: '', blobSha: sha };
    return { content: '', blobSha: '' };
  }

  function allDirsList() {
    const set = new Set();
    for (const f of st.files) {
      const parts = f.path.split('/');
      for (let i = 1; i < parts.length; i++) set.add(parts.slice(0, i).join('/'));
    }
    return [...set].sort();
  }

  async function moveFileItem(oldPath, targetPath) {
    let raw = targetPath;
    if (raw === undefined) {
      raw = await openMoveModal({
        title: 'Move / Rename File',
        currentPath: oldPath,
        isDir: false,
        dirs: allDirsList(),
      });
      if (raw == null) return;
    }
    const newPath = normalizeRepoPath(raw);
    if (!newPath) { await uiAlert('Invalid Path', 'Destination path cannot be empty or contain "..".'); return; }
    if (newPath === oldPath) return;
    if (isKeepFile(newPath)) { await uiAlert('Reserved File Name', `"${KEEP_FILE}" is an internal Git placeholder.`); return; }
    if (st.files.some((f) => f.path === newPath)) { await uiAlert('File Exists', `File "${newPath}" already exists.`); return; }
    if (st.files.some((f) => f.path.startsWith(newPath + '/'))) { await uiAlert('Folder Conflict', `A folder named "${newPath}" already exists.`); return; }

    const wasOpen = filePanels.has(oldPath) || st.open.some((t) => t.path === oldPath);
    const { content, blobSha } = resolveMoveSource(oldPath);

    clearTimeout(draftTimers.get(oldPath));
    draftTimers.delete(oldPath);

    st.drafts.set(newPath, { path: newPath, op: 'upsert', content, blobSha, updatedAt: Date.now() });
    await putDraft(repoKey, st.branch, newPath, 'upsert', content, blobSha);
    await stageCleanupAncestorGitkeeps(newPath);

    if (st.shas[oldPath]) {
      st.drafts.set(oldPath, { path: oldPath, op: 'delete', content: '', blobSha: '', updatedAt: Date.now() });
      await putDraft(repoKey, st.branch, oldPath, 'delete', '');
    } else {
      st.drafts.delete(oldPath);
      await deleteDraft(repoKey, st.branch, oldPath);
    }

    const ps = newPath.split('/');
    for (let i = 1; i < ps.length; i++) st.open_dirs.add(ps.slice(0, i).join('/'));
    if (filePanels.has(oldPath)) closeFilePanel(oldPath);
    if (st.open.some((t) => t.path === oldPath)) closeTab(oldPath);

    rebuildFiles();
    renderPushBar();
    renderTree();
    if (wasOpen) st.multi ? openFilePanel(newPath) : openFile(newPath);
  }

  async function moveFolderItem(oldDir, targetDir) {
    let raw = targetDir;
    if (raw === undefined) {
      raw = await openMoveModal({
        title: 'Move / Rename Folder',
        currentPath: oldDir,
        isDir: true,
        dirs: allDirsList(),
      });
      if (raw == null) return;
    }
    const newDir = normalizeRepoPath(raw);
    if (!newDir) { await uiAlert('Invalid Path', 'Destination folder path cannot be empty or contain "..".'); return; }
    if (newDir === oldDir) return;
    if (newDir.startsWith(oldDir + '/')) { await uiAlert('Invalid Move', 'Cannot move a folder into itself.'); return; }
    if (st.files.some((f) => f.path === newDir)) { await uiAlert('File Conflict', `A file named "${newDir}" already exists.`); return; }

    const prefix = oldDir + '/';
    const targets = st.files.map((f) => f.path).filter((p) => p.startsWith(prefix));
    if (!targets.length) return;
    const targetSet = new Set(targets);
    const moves = targets.map((p) => ({ from: p, to: newDir + p.slice(oldDir.length) }));
    const collision = moves.find((m) => !targetSet.has(m.to) && st.files.some((f) => f.path === m.to));
    if (collision) { await uiAlert('Path Conflict', `Destination "${collision.to}" already exists.`); return; }

    const reopen = [];
    const payloads = moves.map((m) => ({ ...m, ...resolveMoveSource(m.from) }));
    for (const m of payloads) {
      clearTimeout(draftTimers.get(m.from));
      draftTimers.delete(m.from);
      if (!isKeepFile(m.to) && (filePanels.has(m.from) || st.open.some((t) => t.path === m.from))) reopen.push(m.to);

      st.drafts.set(m.to, { path: m.to, op: 'upsert', content: m.content, blobSha: m.blobSha, updatedAt: Date.now() });
      await putDraft(repoKey, st.branch, m.to, 'upsert', m.content, m.blobSha);

      if (st.shas[m.from]) {
        st.drafts.set(m.from, { path: m.from, op: 'delete', content: '', blobSha: '', updatedAt: Date.now() });
        await putDraft(repoKey, st.branch, m.from, 'delete', '');
      } else {
        st.drafts.delete(m.from);
        await deleteDraft(repoKey, st.branch, m.from);
      }

      if (filePanels.has(m.from)) closeFilePanel(m.from);
      if (st.open.some((t) => t.path === m.from)) closeTab(m.from);
    }

    await stageCleanupAncestorGitkeeps(newDir);
    if (st.open_dirs.has(oldDir)) { st.open_dirs.delete(oldDir); st.open_dirs.add(newDir); }
    const ps = newDir.split('/');
    for (let i = 1; i < ps.length; i++) st.open_dirs.add(ps.slice(0, i).join('/'));

    rebuildFiles();
    renderPushBar();
    renderTree();
    for (const p of reopen) st.multi ? openFilePanel(p) : openFile(p);
  }

  const remoteTextCache = new Map(); // sha -> text (dùng chung cho Diff & Global Search)
  async function getRemoteText(path) {
    const sha = st.shas[path] || st.drafts.get(path)?.blobSha;
    if (!sha) return '';
    if (remoteTextCache.has(sha)) return remoteTextCache.get(sha);
    const b = await gh(`${rp}/git/blobs/${sha}`);
    let txt = '';
    try { txt = b64dec(b.content); } catch { txt = null; }
    if (txt && txt.includes('\u0000')) txt = null;
    remoteTextCache.set(sha, txt);
    return txt;
  }

  const SKIP_UPLOAD = /(^|\/)(\.git|node_modules|\.DS_Store|Thumbs\.db)(\/|$)/i;
  async function uploadEntries(entries, prefix = '') {
    // entries: [{ relPath, file }]
    const clean = entries.filter((e) => e.relPath && !SKIP_UPLOAD.test(e.relPath) && !isKeepFile(e.relPath));
    if (!clean.length) return;
    if (clean.length > 50) {
      const ok = await uiConfirm('Stage Upload', `Stage ${clean.length} files into "${prefix ? prefix + '/' : '/ (root)'}"?`, `Stage ${clean.length} files`);
      if (!ok) return;
    }
    let added = 0;
    for (const { relPath, file } of clean) {
      const path = normalizeRepoPath(prefix ? `${prefix}/${relPath}` : relPath);
      if (!path || isKeepFile(path)) continue;
      if (st.files.some((f) => f.path.startsWith(path + '/'))) continue;
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let isBin = false;
      for (let i = 0; i < Math.min(bytes.length, 4096); i++) { if (bytes[i] === 0) { isBin = true; break; } }
      let content = '', isBase64 = false;
      if (isBin) {
        let bin = '';
        const CHUNK = 0x8000;
        for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
        content = btoa(bin);
        isBase64 = true;
      } else {
        content = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      }
      const localSha = await gitBlobSha(content, isBase64);
      if (st.shas[path] && localSha === st.shas[path]) {
        // Nội dung file upload trùng hệt bản trên GitHub => bỏ qua, không đánh dấu thay đổi
        continue;
      }
      const rec = await putDraft(repoKey, st.branch, path, 'upsert', content, '', isBase64, st.shas[path] || '');
      st.drafts.set(path, rec);
      await stageCleanupAncestorGitkeeps(path);
      const ps = path.split('/');
      for (let i = 1; i < ps.length; i++) st.open_dirs.add(ps.slice(0, i).join('/'));
      added++;
    }
    if (added) {
      rebuildFiles();
      renderPushBar();
      renderTree();
    }
  }

  async function uploadFiles(fileList, prefix = '', keepRelPath = false) {
    const entries = [...(fileList || [])].map((file) => ({
      relPath: keepRelPath && file.webkitRelativePath ? file.webkitRelativePath : file.name,
      file,
    }));
    await uploadEntries(entries, prefix);
  }

  async function readDroppedItems(dt) {
    const items = [...(dt?.items || [])];
    const entries = [];
    const walk = async (entry, base = '') => {
      if (!entry) return;
      const rel = base ? `${base}/${entry.name}` : entry.name;
      if (SKIP_UPLOAD.test(rel)) return;
      if (entry.isFile) {
        const file = await new Promise((res) => entry.file(res, () => res(null)));
        if (file) entries.push({ relPath: rel, file });
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        for (;;) {
          const batch = await new Promise((res) => reader.readEntries(res, () => res([])));
          if (!batch.length) break;
          for (const child of batch) await walk(child, rel);
        }
      }
    };
    const hasEntry = items.some((it) => typeof it.webkitGetAsEntry === 'function');
    if (hasEntry) {
      for (const it of items) {
        const ent = it.webkitGetAsEntry?.();
        if (ent) await walk(ent, '');
      }
      return entries;
    }
    return [...(dt?.files || [])].map((file) => ({ relPath: file.name, file }));
  }

  async function pickDirectoryNative(dest) {
    if (typeof window.showDirectoryPicker !== 'function') {
      uploadDest = dest;
      upDirInput.value = '';
      upDirInput.click();
      return;
    }
    try {
      const rootHandle = await window.showDirectoryPicker({ mode: 'read' });
      const entries = [];
      const walk = async (handle, base) => {
        for await (const [name, child] of handle.entries()) {
          const rel = `${base}/${name}`;
          if (SKIP_UPLOAD.test(rel)) continue;
          if (child.kind === 'file') entries.push({ relPath: rel, file: await child.getFile() });
          else if (child.kind === 'directory') await walk(child, rel);
        }
      };
      await walk(rootHandle, rootHandle.name);
      await uploadEntries(entries, dest);
    } catch (e) {
      if (e?.name !== 'AbortError') await uiAlert('Upload Folder Failed', e.message);
    }
  }

  async function syncRemote() {
    const btn = $('#ws-sync');
    if (btn) { btn.disabled = true; btn.textContent = '...'; }
    try {
      await Promise.all([loadTree(), loadBranches()]);
      for (const f of filePanels.values()) if (!st.drafts.has(f.tab.path)) await loadPanel(f);
      for (const t of st.open) if (!st.drafts.has(t.path)) await reloadFile(t.path);
      refreshRun();
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Sync'; }
    }
  }

  function openSearch() {
    const paths = st.files.map((f) => f.path).filter((p) => !isKeepFile(p));
    openGlobalSearchModal({
      files: paths,
      fetchText: async (p) => {
        const d = st.drafts.get(p);
        if (d && d.op === 'upsert' && !d.isBase64 && !d.blobSha) return d.content;
        return getRemoteText(p);
      },
      onOpenFile: (p) => (st.multi ? openFilePanel(p) : openFile(p)),
    });
  }

  function openHistory() {
    openHistoryModal({
      gh, rp, branch: st.branch,
      onRestoreFile: async (path, content) => {
        st.drafts.set(path, { path, op: 'upsert', content, blobSha: '', isBase64: false, updatedAt: Date.now() });
        await putDraft(repoKey, st.branch, path, 'upsert', content);
        await stageCleanupAncestorGitkeeps(path);
        rebuildFiles(); renderPushBar(); renderTree();
        const fp = filePanels.get(path);
        if (fp) { fp.tab.text = content; paintPanel(fp); }
      },
    });
  }

  function openHub() {
    openHubModal({
      gh, rp, branch: st.branch, defaultBranch: main,
      onPrCreated: (url) => { st.pr = url; renderBranch(); },
    });
  }

  function openQuickOpen() {
    const paths = st.files.map((f) => f.path).filter((p) => !isKeepFile(p)).sort();
    openQuickOpenModal({ paths, onPick: (p) => (st.multi ? openFilePanel(p) : openFile(p)) });
  }

  async function pushAll() {
    if (pushing) return;
    // Flush mọi debounce lưu nháp đang chờ
    for (const [p, id] of draftTimers) {
      clearTimeout(id);
      const d = st.drafts.get(p);
      if (d) await putDraft(repoKey, st.branch, p, d.op, d.content, d.blobSha || '', !!d.isBase64);
      else await deleteDraft(repoKey, st.branch, p);
    }
    draftTimers.clear();

    const allUpserts = [], allDeletes = [];
    for (const d of st.drafts.values()) {
      if (d.op === 'upsert') allUpserts.push(d);
      else if (d.op === 'delete' && st.shas[d.path]) allDeletes.push(d);
    }
    if (!allUpserts.length && !allDeletes.length) return;

    // Tạo danh sách hiển thị cho hộp thoại Review & Diff (ẩn .gitkeep dọn nội bộ)
    const reviewItems = [];
    for (const d of allUpserts) {
      const isDir = isKeepFile(d.path);
      const label = isDir ? d.path.slice(0, -(KEEP_FILE.length + 1)) + '/' : d.path;
      const kind = isDir ? 'dir' : st.shas[d.path] ? 'mod' : 'add';
      reviewItems.push({ path: d.path, label, kind, draft: d });
    }
    for (const d of allDeletes) {
      if (isKeepFile(d.path)) {
        const dirPrefix = d.path.slice(0, -KEEP_FILE.length);
        if (st.files.some((f) => f.path.startsWith(dirPrefix))) continue; // dọn .gitkeep nội bộ
        reviewItems.push({ path: d.path, label: dirPrefix, kind: 'del', draft: d });
      } else {
        reviewItems.push({ path: d.path, label: d.path, kind: 'del', draft: d });
      }
    }
    const onlyDeletes = !allUpserts.length && allDeletes.length > 0;
    const defaultMsg = reviewItems.length === 1
      ? (onlyDeletes ? `Delete ${reviewItems[0].label}` : reviewItems[0].kind === 'mod' ? `Update ${reviewItems[0].label}` : `Create ${reviewItems[0].label}`)
      : (onlyDeletes ? `Delete ${reviewItems.length} items` : `Update ${reviewItems.length} items`);

    const review = await openPushReviewModal({
      branch: st.branch,
      items: reviewItems,
      defaultMsg,
      loadDiff: async (it) => {
        const d = it.draft;
        if (it.kind === 'dir') return { note: `New empty folder "${it.label}" (tracked via hidden .gitkeep).` };
        if (d.isBase64) return { note: `Binary file upload (${Math.round((d.content.length * 3) / 4)} bytes).` };
        if (d.blobSha) return { note: `Moved/renamed file (reuses Git blob ${d.blobSha.slice(0, 7)}).` };
        if (d.op === 'delete') {
          const oldText = await getRemoteText(d.path);
          if (oldText == null) return { note: 'Binary file deleted.' };
          return { oldText, newText: '' };
        }
        const oldText = st.shas[d.path] ? await getRemoteText(d.path) : '';
        if (oldText == null) return { note: 'Binary file replaced.' };
        return { oldText, newText: d.content };
      },
    });
    if (!review) return;
    const commitMsg = review.message;
    const chosenSet = new Set(review.selectedPaths);

    const upserts = allUpserts.filter((d) => chosenSet.has(d.path));
    const deletes = allDeletes.filter((d) => {
      if (chosenSet.has(d.path)) return true;
      // Tự đính kèm dọn .gitkeep ở thư mục cha nếu có file mới bên trong được chọn push
      if (isKeepFile(d.path)) {
        const dirPrefix = d.path.slice(0, -KEEP_FILE.length);
        return upserts.some((u) => u.path.startsWith(dirPrefix));
      }
      return false;
    });
    if (!upserts.length && !deletes.length) return;

    pushing = true;
    renderPushBar();
    try {
      let headSha = null;
      let wasEmpty = false;
      try {
        const ref = await gh(`${rp}/git/ref/heads/${encPath(st.branch)}`);
        headSha = ref.object.sha;
      } catch (e) {
        if (/^(404|409)\b/.test(e.message)) wasEmpty = true;
        else throw e;
      }

      // Cảnh báo nếu nhánh từ xa đã có commit mới kể từ lúc tải
      if (headSha && st.headSha && headSha !== st.headSha) {
        const cont = await uiConfirm(
          'Remote Branch Updated',
          `Branch "${st.branch}" has new commits on GitHub since your last sync. Continue pushing your selected changes on top of the latest remote HEAD?`,
          'Push Anyway',
        );
        if (!cont) { pushing = false; renderPushBar(); return; }
      }

      let finalTreeSha = null;
      if (wasEmpty) {
        // Repo trống chưa có commit đầu tiên: tạo commit khởi tạo bằng Contents API
        const first = upserts.shift();
        if (!first) throw new Error('No files to initialize the repository.');
        const initRes = await gh(`${rp}/contents/${encPath(first.path)}`, {
          method: 'PUT',
          body: JSON.stringify({ message: commitMsg, content: first.isBase64 ? first.content : b64enc(first.content), branch: st.branch }),
        });
        headSha = initRes.commit.sha;
        finalTreeSha = initRes.commit.tree?.sha || null;
      }

      if (upserts.length || deletes.length) {
        const headCommit = await gh(`${rp}/git/commits/${headSha}`);
        const tree = [];
        for (const d of upserts) {
          if (d.blobSha) {
            tree.push({ path: d.path, mode: '100644', type: 'blob', sha: d.blobSha });
          } else if (d.isBase64) {
            const blob = await gh(`${rp}/git/blobs`, { method: 'POST', body: JSON.stringify({ content: d.content, encoding: 'base64' }) });
            tree.push({ path: d.path, mode: '100644', type: 'blob', sha: blob.sha });
          } else {
            tree.push({ path: d.path, mode: '100644', type: 'blob', content: d.content });
          }
        }
        for (const d of deletes) tree.push({ path: d.path, mode: '100644', type: 'blob', sha: null });

        const newTree = await gh(`${rp}/git/trees`, {
          method: 'POST',
          body: JSON.stringify({ base_tree: headCommit.tree.sha, tree }),
        });
        const newCommit = await gh(`${rp}/git/commits`, {
          method: 'POST',
          body: JSON.stringify({ message: commitMsg, tree: newTree.sha, parents: [headSha] }),
        });
        await gh(`${rp}/git/refs/heads/${encPath(st.branch)}`, {
          method: 'PATCH',
          body: JSON.stringify({ sha: newCommit.sha }),
        });
        headSha = newCommit.sha;
        finalTreeSha = newTree.sha;
      }

      st.headSha = headSha;
      const pushedPaths = new Set([...review.selectedPaths, ...deletes.map((d) => d.path)]);
      const allCleared = [...st.drafts.keys()].every((p) => pushedPaths.has(p));
      if (allCleared) {
        await clearDrafts(repoKey, st.branch);
        st.drafts.clear();
      } else {
        for (const p of pushedPaths) {
          st.drafts.delete(p);
          await deleteDraft(repoKey, st.branch, p);
        }
      }

      // Đọc cây trực tiếp theo SHA tree vừa commit (tránh cache tạm thời của nhánh trên GitHub)
      if (finalTreeSha) {
        const t = await gh(`${rp}/git/trees/${finalTreeSha}?recursive=1`);
        st.truncated = t.truncated;
        st.remoteFiles = t.tree.filter((x) => x.type === 'blob');
        st.shas = Object.fromEntries(st.remoteFiles.map((f) => [f.path, f.sha]));
        rebuildFiles();
      } else {
        await loadTree();
      }

      for (const f of filePanels.values()) {
        if (!pushedPaths.has(f.tab.path)) continue;
        f.tab.orig = f.tab.text;
        f.tab.localNew = false;
        f.tab.sha = st.shas[f.tab.path] || f.tab.sha;
        paintPanel(f);
      }
      for (const t of st.open) {
        if (!pushedPaths.has(t.path)) continue;
        t.orig = t.text;
        t.localNew = false;
        t.sha = st.shas[t.path] || t.sha;
      }
      renderCode();
      renderTabs();
      renderTree();
      if (wasEmpty) loadBranches();
      refreshRun();
    } catch (e) {
      await uiAlert('Push Failed', e.message);
    } finally {
      pushing = false;
      renderPushBar();
    }
  }

  async function discardAll() {
    const n = visiblePendingCount();
    if (!n || pushing) return;
    const ok = await uiConfirm('Discard Local Changes', `Discard all ${n} unpushed ${n === 1 ? 'change' : 'changes'} on branch ${st.branch}?`, 'Discard');
    if (!ok) return;
    for (const id of draftTimers.values()) clearTimeout(id);
    draftTimers.clear();
    await clearDrafts(repoKey, st.branch);
    st.drafts.clear();
    rebuildFiles();
    for (const [p, fp] of [...filePanels.entries()]) {
      if (!st.shas[p]) closeFilePanel(p);
      else loadPanel(fp);
    }
    for (const t of [...st.open]) {
      if (!st.shas[t.path]) closeTab(t.path);
      else reloadFile(t.path);
    }
    renderPushBar();
    renderTree();
  }

  $('#ws-new-file').onclick = () => createNewFile('');
  $('#ws-new-dir').onclick = () => createNewFolder('');
  const upInput = $('#ws-upload-in'), upDirInput = $('#ws-upload-dir');
  let uploadDest = '';
  $('#ws-upload').onclick = () => {
    openUploadModal({
      dirs: allDirsList(),
      onPick: (kind, dest) => {
        uploadDest = dest;
        if (kind === 'dir') pickDirectoryNative(dest);
        else { upInput.value = ''; upInput.click(); }
      },
      onDrop: async (dt, dest) => {
        const entries = await readDroppedItems(dt);
        await uploadEntries(entries, dest);
      },
    });
  };
  upInput.onchange = () => uploadFiles(upInput.files, uploadDest, false);
  upDirInput.onchange = () => uploadFiles(upDirInput.files, uploadDest, true);
  $('#ws-search').onclick = () => openSearch();
  $('#ws-history').onclick = () => openHistory();
  $('#ws-hub').onclick = () => openHub();
  $('#ws-sync').onclick = () => syncRemote();
  $('#ws-push').onclick = () => pushAll();
  $('#ws-discard').onclick = () => discardAll();

  // ---------- cây file ----------
  async function loadTree() {
    $('#ws-files').innerHTML = '<p class="muted">Loading files...</p>';
    try {
      st.drafts = await loadDrafts(repoKey, st.branch);
    } catch {
      st.drafts = new Map();
    }
    try {
      const [t, ref] = await Promise.all([
        gh(`${rp}/git/trees/${encodeURIComponent(st.branch)}?recursive=1`),
        gh(`${rp}/git/ref/heads/${encPath(st.branch)}`).catch(() => null),
      ]);
      st.headSha = ref?.object?.sha || st.headSha || null;
      st.truncated = t.truncated;
      st.remoteFiles = t.tree.filter((x) => x.type === 'blob');
      st.shas = Object.fromEntries(st.remoteFiles.map((f) => [f.path, f.sha]));
      rebuildFiles();
      renderPushBar();
      renderTree();
    } catch (e) {
      if (e.message.startsWith('409')) {
        st.headSha = null;
        st.remoteFiles = [];
        st.shas = {};
        rebuildFiles();
        renderPushBar();
        if (st.files.length) renderTree();
        else $('#ws-files').innerHTML = '<p class="muted" style="padding:8px">Repository is empty — click "+F", "+D", or "↑" to get started.</p>';
      } else {
        renderPushBar();
        $('#ws-files').innerHTML = `<p class="err">${esc(e.message)}</p>`;
      }
    }
  }

  const filePanels = new Map(); // path -> { o, el, tab }  (chế độ nhiều file: mỗi file một khung 3D)
  function buildNested(paths) {
    const rootN = { dirs: {}, files: [] };
    for (const p of paths) {
      const parts = p.split('/');
      let n = rootN;
      parts.slice(0, -1).forEach((d) => { n = n.dirs[d] ||= { dirs: {}, files: [] }; });
      if (!isKeepFile(p)) n.files.push(p);
    }
    return rootN;
  }
  const isAct = (f) => (st.multi ? filePanels.has(f) : st.active === f);
  let rowI = 0;
  function dirtySets() {
    const files = new Map(), dirs = new Set();
    for (const [p, info] of st.status) {
      if (info.code === 'D') continue;
      if (!isKeepFile(p)) files.set(p, info.code);
      const parts = p.split('/');
      for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
    }
    return { files, dirs };
  }
  function renderNode(n, prefix, depth, force, dirty) {
    let h = '';
    for (const d of Object.keys(n.dirs).sort()) {
      const path = prefix + d;
      const open = force || st.open_dirs.has(path);
      const child = n.dirs[d];
      h += `<div class="fn dir${dirty.dirs.has(path) ? ' dirty' : ''}" draggable="true" style="--i:${Math.min(rowI++, 45)};padding-left:${depth * 14 + 8}px" data-dir="${esc(path)}"><span class="fn-lbl">${open ? '▾' : '▸'} ${esc(d)}</span><span class="dir-acts"><button type="button" data-nf="${esc(path)}" title="New file in ${esc(path)}">+F</button><button type="button" data-nd="${esc(path)}" title="New folder in ${esc(path)}">+D</button><button type="button" data-md="${esc(path)}" title="Move / Rename folder ${esc(path)}">→</button><button type="button" class="del" data-dd="${esc(path)}" title="Delete folder ${esc(path)}">×</button></span></div>`;
      if (open) h += renderNode(child, path + '/', depth + 1, force, dirty);
    }
    for (const f of n.files.sort()) {
      const stCode = dirty.files.get(f) || '';
      h += `<div class="fn file ${isAct(f) ? 'act' : ''}${stCode ? ' dirty' : ''}" draggable="true" style="--i:${Math.min(rowI++, 45)};padding-left:${depth * 14 + 8}px${filePanels.get(f)?.color ? ';--wc:' + filePanels.get(f).color : ''}" data-file="${esc(f)}"><span class="fn-lbl">${esc(f.split('/').pop())}</span>${stCode ? `<span class="git-st ${stCode.toLowerCase()}" title="${stCode === 'A' ? 'Added (local)' : 'Modified (local)'}">${stCode}</span>` : ''}<span class="dir-acts"><button type="button" data-mf="${esc(f)}" title="Move / Rename file ${esc(f)}">→</button><button type="button" class="del" data-df="${esc(f)}" title="Delete file ${esc(f)}">×</button></span></div>`;
    }
    return h;
  }
  function renderTree() {
    const q = st.filter;
    const matchPath = (p) => (isKeepFile(p) ? p.slice(0, Math.max(0, p.length - KEEP_FILE.length - 1)) : p);
    const paths = st.files.map((f) => f.path).filter((p) => {
      if (p === KEEP_FILE) return false;
      if (!q) return true;
      return matchPath(p).toLowerCase().includes(q);
    });
    rowI = 0;
    const html = renderNode(buildNested(paths), '', 0, !!q, dirtySets());
    const first = !st.treeShown && paths.length > 0; // lần đầu: các dòng hiện lần lượt như đang viết ra
    if (paths.length) st.treeShown = true;
    $('#ws-files').classList.toggle('fresh', first);
    if (first) setTimeout(() => $('#ws-files')?.classList.remove('fresh'), 2800);
    $('#ws-files').innerHTML = (html || '<p class="muted">No files.</p>') + (st.truncated ? '<p class="err">Tree too large, partially shown.</p>' : '');
    let dragItem = null;
    const filesEl = $('#ws-files');
    const clearDrop = () => { filesEl.classList.remove('drop-root'); filesEl.querySelectorAll('.drop-on').forEach((x) => x.classList.remove('drop-on')); };
    const parentOf = (p) => { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); };

    filesEl.querySelectorAll('.dir').forEach((el) => {
      el.onclick = () => {
        const d = el.dataset.dir;
        st.open_dirs.has(d) ? st.open_dirs.delete(d) : st.open_dirs.add(d);
        renderTree();
      };
      el.ondragstart = (e) => { dragItem = { kind: 'dir', path: el.dataset.dir }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', el.dataset.dir); };
      el.ondragend = () => { dragItem = null; clearDrop(); };
      el.ondragover = (e) => {
        if (!dragItem && e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); e.stopPropagation(); clearDrop(); el.classList.add('drop-on'); return; }
        if (!dragItem) return;
        const target = el.dataset.dir;
        if (dragItem.kind === 'dir' && (target === dragItem.path || target.startsWith(dragItem.path + '/'))) return;
        if (parentOf(dragItem.path) === target) return;
        e.preventDefault(); e.stopPropagation();
        clearDrop();
        el.classList.add('drop-on');
      };
      el.ondrop = async (e) => {
        if (!dragItem && e.dataTransfer?.items?.length) { e.preventDefault(); e.stopPropagation(); clearDrop(); await uploadEntries(await readDroppedItems(e.dataTransfer), el.dataset.dir); return; }
        if (!dragItem) return;
        e.preventDefault(); e.stopPropagation();
        const item = dragItem; dragItem = null; clearDrop();
        const name = item.path.split('/').pop();
        const dest = `${el.dataset.dir}/${name}`;
        item.kind === 'dir' ? moveFolderItem(item.path, dest) : moveFileItem(item.path, dest);
      };
    });
    filesEl.querySelectorAll('[data-nf]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); createNewFile(b.dataset.nf); }));
    filesEl.querySelectorAll('[data-nd]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); createNewFolder(b.dataset.nd); }));
    filesEl.querySelectorAll('[data-md]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); moveFolderItem(b.dataset.md); }));
    filesEl.querySelectorAll('[data-dd]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); deleteFolderItem(b.dataset.dd); }));
    filesEl.querySelectorAll('[data-mf]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); moveFileItem(b.dataset.mf); }));
    filesEl.querySelectorAll('[data-df]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); deleteFileItem(b.dataset.df); }));
    filesEl.querySelectorAll('.file').forEach((el) => {
      el.onclick = () => (st.multi ? openFilePanel(el.dataset.file) : openFile(el.dataset.file));
      el.ondragstart = (e) => { dragItem = { kind: 'file', path: el.dataset.file }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', el.dataset.file); };
      el.ondragend = () => { dragItem = null; clearDrop(); };
    });
    filesEl.ondragover = (e) => {
      if (!dragItem && e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); clearDrop(); filesEl.classList.add('drop-root'); return; }
      if (!dragItem || !dragItem.path.includes('/')) return;
      e.preventDefault();
      clearDrop();
      filesEl.classList.add('drop-root');
    };
    filesEl.ondragleave = (e) => { if (e.target === filesEl) filesEl.classList.remove('drop-root'); };
    filesEl.ondrop = async (e) => {
      if (!dragItem && e.dataTransfer?.items?.length) { e.preventDefault(); clearDrop(); await uploadEntries(await readDroppedItems(e.dataTransfer), ''); return; }
      if (!dragItem || !dragItem.path.includes('/')) return;
      e.preventDefault();
      const item = dragItem; dragItem = null; clearDrop();
      const name = item.path.split('/').pop();
      item.kind === 'dir' ? moveFolderItem(item.path, name) : moveFileItem(item.path, name);
    };
  }

  // ---------- chế độ nhiều file: mỗi file một khung code 3D, mở cùng lúc ----------
  // mỗi file một khung độc lập, rải thoải mái trong không gian 3D: cung cong hướng về phía người xem, nhiều hàng khi nhiều file
  // FILES (danh sách + HINO) nằm GIỮA; các khung file mở lần lượt: 1 phải, 2 trái, 3 trên, 4 dưới, rồi 4 góc (phải-trên, trái-trên, phải-dưới, trái-dưới), rồi các vòng ngoài
  const CELL_X = 27, CELL_Y = 27;
  const SLOT_CELLS = (() => {
    const prio = (i, j) => (j === 0 ? (i > 0 ? 0 : 1) : i === 0 ? (j > 0 ? 2 : 3) : 4 + (i > 0 ? 0 : 1) + (j > 0 ? 0 : 2));
    const cells = [];
    for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) if (i || j) cells.push([i, j]);
    cells.sort((a, b) => Math.max(Math.abs(a[0]), Math.abs(a[1])) - Math.max(Math.abs(b[0]), Math.abs(b[1])) || Math.abs(a[0]) + Math.abs(a[1]) - Math.abs(b[0]) - Math.abs(b[1]) || prio(...a) - prio(...b) || a[0] - b[0] || a[1] - b[1]);
    return cells.map(([i, j]) => [i * CELL_X, j * CELL_Y]);
  })();
  const PAL = ['#00ff66']; // một màu duy nhất (màu chủ đề) cho mọi khung file và dây nối
  let fitKey = '';
  function layout() {
    // mỗi file giữ một ô (slot) cố định: mở file mới không làm các khung cũ xê dịch hay vẽ lại
    const fps = [...filePanels.values()], used = new Set(fps.map((f) => f.slot).filter((x) => x != null));
    for (const f of fps) if (f.slot == null) { let k = 0; while (used.has(k)) k++; f.slot = k; used.add(k); }
    const pos = (k) => SLOT_CELLS[k % SLOT_CELLS.length];
    for (const f of fps) {
      f.color = PAL[f.slot % PAL.length];
      f.el.style.borderColor = f.color; f.el.style.setProperty('--wc', f.color);
      if (f.o.userData.moved) continue; // panel người dùng đã tự kéo: giữ nguyên chỗ
      const [x, y] = pos(f.slot);
      f.o.position.set(x, y, f.o.position.z || 0.6);
      f.o.rotation.y = 0;
    }
    if (!filesPanel.userData.moved) filesPanel.position.set(0, 0, filesPanel.position.z || 0.6);
    const xs = [...used].map((k) => pos(k)), ext = Math.max(11, ...xs.map((c) => Math.abs(c[0]) + 10)), T = Math.max(15, ...xs.map((c) => c[1] + 12)), B = Math.min(-15, ...xs.map((c) => c[1] - 12));
    const key = ext + ':' + T + ':' + B;
    if (key !== fitKey) { // chỉ chỉnh camera khi phạm vi các khung đổi
      fitKey = key;
      sp.refit([2 * ext + 8, T - B + 6], [0, (T + B) / 2, 0]);
    }
    paintRows();
  }
  function paintRows() {
    const el = $('#ws-files'); if (!el) return;
    el.querySelectorAll('.fn.file').forEach((r) => { const c = filePanels.get(r.dataset.file)?.color; if (c) r.style.setProperty('--wc', c); else r.style.removeProperty('--wc'); });
  }
  function downloadTab(tab) {
    const a = document.createElement('a');
    if (tab.binary && tab.base64) {
      const bin = atob(tab.base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      a.href = URL.createObjectURL(new Blob([bytes]));
    } else {
      a.href = URL.createObjectURL(new Blob([tab.text ?? ''], { type: 'text/plain;charset=utf-8' }));
    }
    a.download = tab.path.split('/').pop() || 'file';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function paintPanel(fp) {
    const { tab, el } = fp;
    const bar = el.querySelector('.bar'), wrap = el.querySelector('.codewrap');
    el.querySelector('.ws-find')?.remove();
    if (tab.loading) { bar.innerHTML = ''; wrap.innerHTML = '<div class="empty">Loading...</div>'; return; }
    if (tab.error) { bar.innerHTML = ''; wrap.innerHTML = `<div class="empty err">${esc(tab.error)}</div>`; return; }
    if (tab.binary) {
      bar.innerHTML = `<span class="muted grow">${esc(tab.path)} (${tab.size} B)</span><button type="button" data-copy title="Copy file path">Copy</button><button type="button" data-dl title="Download file" aria-label="Download">${ICO_DOWNLOAD}</button>`;
      bar.querySelector('[data-copy]').onclick = () => navigator.clipboard?.writeText(tab.path);
      bar.querySelector('[data-dl]').onclick = () => downloadTab(tab);
      wrap.innerHTML = tab.image ? `<div class="imgview"><img src="${tab.image}" alt="${esc(tab.path)}" draggable="false"></div>` : `<div class="empty">Binary file (${tab.size} bytes), preview unavailable.</div>`;
      return;
    }
    const isDirty = isTabDirty(tab);
    bar.innerHTML = `<span class="muted grow" data-stat>${tab.text.split('\n').length}L · ${isDirty ? 'unpushed' : 'synced'}</span><button type="button" data-find title="Find & Replace (Ctrl+F)">Find</button><button type="button" data-copy title="Copy file path">Copy</button><button type="button" data-dl title="Download file" aria-label="Download">${ICO_DOWNLOAD}</button><button type="button" data-revert ${isDirty ? '' : 'hidden'} ${pushing || !isDirty ? 'disabled' : ''}>${tab.localNew ? 'Del' : 'Revert'}</button><button type="button" class="primary" data-push ${isDirty ? '' : 'hidden'} ${pushing || !isDirty ? 'disabled' : ''}>Push</button>`;

    const findBar = document.createElement('div');
    findBar.className = 'ws-find';
    findBar.hidden = true;
    findBar.innerHTML = `<input data-fq placeholder="Find..." spellcheck="false" /><input data-fr placeholder="Replace..." spellcheck="false" /><button type="button" data-fn>Next</button><button type="button" data-f1>Rep</button><button type="button" data-fa>All</button><button type="button" data-fx title="Close">×</button>`;
    bar.insertAdjacentElement('afterend', findBar);

    const lines = () => Array.from({ length: tab.text.split('\n').length }, (_, i) => i + 1).join('\n');
    wrap.innerHTML = '<pre class="ln"></pre><div class="ed-stack"><pre class="hl" aria-hidden="true"></pre><textarea spellcheck="false" wrap="off"></textarea></div>';
    const ta = wrap.querySelector('textarea'), ln = wrap.querySelector('.ln'), hl = wrap.querySelector('.hl');
    const stat = bar.querySelector('[data-stat]'), revBtn = bar.querySelector('[data-revert]'), pushBtn = bar.querySelector('[data-push]');
    const syncHL = () => { hl.innerHTML = highlightCode(tab.text, tab.path); hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft; };
    ta.value = tab.text; ln.textContent = lines(); syncHL();
    ta.onscroll = () => { ln.scrollTop = ta.scrollTop; hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft; };
    ta.oninput = () => {
      tab.text = ta.value;
      ln.textContent = lines();
      syncHL();
      scheduleFileDraft(tab);
      const dirtyNow = isTabDirty(tab);
      stat.textContent = `${tab.text.split('\n').length}L · ${dirtyNow ? 'unpushed' : 'synced'}`;
      revBtn.hidden = !dirtyNow;
      revBtn.disabled = pushing || !dirtyNow;
      pushBtn.hidden = !dirtyNow;
      pushBtn.disabled = pushing || !dirtyNow;
    };
    const fq = findBar.querySelector('[data-fq]'), fr = findBar.querySelector('[data-fr]');
    const openFind = () => { findBar.hidden = false; fq.focus(); fq.select(); };
    const findNext = () => {
      const q = fq.value;
      if (!q) return false;
      const start = ta.selectionEnd ?? 0;
      let idx = ta.value.indexOf(q, start);
      if (idx < 0) idx = ta.value.indexOf(q, 0);
      if (idx < 0) return false;
      ta.focus();
      ta.setSelectionRange(idx, idx + q.length);
      return true;
    };
    bar.querySelector('[data-find]').onclick = () => (findBar.hidden ? openFind() : (findBar.hidden = true));
    bar.querySelector('[data-copy]').onclick = () => navigator.clipboard?.writeText(tab.path);
    bar.querySelector('[data-dl]').onclick = () => downloadTab(tab);
    findBar.querySelector('[data-fn]').onclick = findNext;
    findBar.querySelector('[data-f1]').onclick = () => {
      const q = fq.value; if (!q) return;
      if (ta.value.slice(ta.selectionStart, ta.selectionEnd) === q || findNext()) {
        ta.setRangeText(fr.value, ta.selectionStart, ta.selectionEnd, 'end');
        ta.oninput();
      }
    };
    findBar.querySelector('[data-fa]').onclick = () => {
      const q = fq.value; if (!q || !ta.value.includes(q)) return;
      ta.value = ta.value.split(q).join(fr.value);
      ta.oninput();
    };
    findBar.querySelector('[data-fx]').onclick = () => { findBar.hidden = true; ta.focus(); };
    fq.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); findNext(); } else if (e.key === 'Escape') { findBar.hidden = true; ta.focus(); } };

    ta.onkeydown = (e) => {
      if (e.key === 'Tab') { e.preventDefault(); ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end'); ta.oninput(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && !e.shiftKey) { e.preventDefault(); openFind(); }
    };
    revBtn.onclick = async () => {
      clearTimeout(draftTimers.get(tab.path));
      draftTimers.delete(tab.path);
      st.drafts.delete(tab.path);
      await deleteDraft(repoKey, st.branch, tab.path);
      rebuildFiles();
      renderPushBar();
      renderTree();
      if (tab.localNew) closeFilePanel(tab.path);
      else { tab.text = tab.orig; paintPanel(fp); }
    };
    pushBtn.onclick = () => pushAll();
  }
  async function loadPanel(fp) {
    try {
      const data = await fetchContent(fp.tab.path);
      Object.assign(fp.tab, data, { loading: false, error: null });
      if (fp.tab.orig === undefined) fp.tab.orig = fp.tab.text;
    } catch (e) { Object.assign(fp.tab, { loading: false, error: e.message }); }
    paintPanel(fp);
  }
  function openFilePanel(path) {
    const had = filePanels.get(path);
    if (had) { u.raisePanel(had.o); return; }
    const body = document.createElement('div');
    body.className = 'ws-edit';
    body.innerHTML = '<div class="bar"></div><div class="codewrap"><div class="empty">Loading...</div></div>';
    const o = mkPanel(path.split('/').pop(), 600, 700, body, { pos: [0, 0, 0] });
    const el = o.element;
    const fp = { o, el, tab: { path, loading: true }, revealed: false, born: performance.now() };
    el.classList.remove('pn-in'); el.classList.add('pn-wait'); // dây chạy ra trước, xong mới hiện khung
    filePanels.set(path, fp);
    el.querySelector('.holo-bar').insertAdjacentHTML('beforeend', '<b class="grow"></b><b data-x style="cursor:pointer;padding:0 4px" title="Close">×</b>');
    el.querySelector('[data-x]').onclick = (e) => { e.stopPropagation(); closeFilePanel(path); };
    layout();
    paintPanel(fp); renderTree();
    return loadPanel(fp);
  }
  function closeFilePanel(path) {
    const fp = filePanels.get(path);
    if (!fp) return;
    fp.animating = false;
    fp.wire?.remove(); fp.stub?.remove(); fp.pulse?.remove(); fp.pulseStub?.remove(); sp.removePanel(fp.o); els.splice(els.indexOf(fp.el), 1);
    filePanels.delete(path);
    layout(); // xếp lại cho khít
    renderTree();
  }

  // Hiệu ứng AI sửa code trực tiếp trên khung file: tự mở, cuộn tới đúng đoạn cần sửa, xoá code cũ rồi gõ code mới
  async function animateAiEdit(path, before, after, signal) {
    if (!path || isKeepFile(path) || !st.multi) return;
    const ps = path.split('/');
    for (let i = 1; i < ps.length; i++) st.open_dirs.add(ps.slice(0, i).join('/'));
    st.work = { path, until: performance.now() + 12000 };
    renderTree();

    const remoteOrig = st.shas[path] ? ((await getRemoteText(path)) ?? before) : '';
    let fp = filePanels.get(path);
    if (!fp) {
      const body = document.createElement('div');
      body.className = 'ws-edit';
      body.innerHTML = '<div class="bar"></div><div class="codewrap"></div>';
      const o = mkPanel(path.split('/').pop(), 600, 700, body, { pos: [0, 0, 0] });
      const el = o.element;
      fp = { o, el, tab: { path, text: before, orig: remoteOrig, localNew: !st.shas[path], loading: false, error: null, binary: false }, revealed: true, born: performance.now() };
      el.classList.remove('pn-wait'); el.classList.add('pn-in');
      filePanels.set(path, fp);
      el.querySelector('.holo-bar').insertAdjacentHTML('beforeend', '<b class="grow"></b><b data-x style="cursor:pointer;padding:0 4px" title="Close">×</b>');
      el.querySelector('[data-x]').onclick = (e) => { e.stopPropagation(); closeFilePanel(path); };
      layout();
      paintPanel(fp);
      renderTree();
    } else {
      u.raisePanel(fp.o);
      fp.revealed = true;
      fp.el.classList.remove('pn-wait');
      fp.el.classList.add('pn-in');
      const keepOrig = fp.tab.orig !== undefined ? fp.tab.orig : remoteOrig;
      Object.assign(fp.tab, { text: before, orig: keepOrig, localNew: !st.shas[path], loading: false, error: null, binary: false });
      paintPanel(fp);
    }

    const wrap = fp.el.querySelector('.codewrap');
    const ta = wrap?.querySelector('textarea'), ln = wrap?.querySelector('.ln'), hl = wrap?.querySelector('.hl');
    if (!ta || !ln || !hl) return;

    // Tìm chính xác đoạn thay đổi giữa before và after
    let pLen = 0;
    const minLen = Math.min(before.length, after.length);
    while (pLen < minLen && before.charCodeAt(pLen) === after.charCodeAt(pLen)) pLen++;
    let sLen = 0;
    while (sLen < minLen - pLen && before.charCodeAt(before.length - 1 - sLen) === after.charCodeAt(after.length - 1 - sLen)) sLen++;
    const prefix = before.slice(0, pLen);
    const oldPart = before.slice(pLen, before.length - sLen);
    const newPart = after.slice(pLen, after.length - sLen);
    const suffix = before.slice(before.length - sLen);

    const preHtml = highlightCode(prefix, path);
    const sufHtml = highlightCode(suffix, path);
    const baseLine = prefix.split('\n').length - 1;
    const lh = parseFloat(getComputedStyle(ta).lineHeight) || 20.15;
    const scrollToLine = (lineIdx) => {
      const top = Math.max(0, lineIdx * lh - ta.clientHeight * 0.35);
      ta.scrollTop = top; ln.scrollTop = top; hl.scrollTop = top;
    };
    let lastLines = -1;
    const syncLines = (text) => {
      const n = text.split('\n').length;
      if (n !== lastLines) {
        lastLines = n;
        ln.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n');
      }
    };
    const alive = () => !closed && filePanels.get(path) === fp && !signal?.aborted;
    const waitMs = (ms) => new Promise((res) => {
      if (!alive()) return res();
      const id = setTimeout(res, ms);
      signal?.addEventListener('abort', () => { clearTimeout(id); res(); }, { once: true });
    });
    const runAnim = (dur, draw) => new Promise((res) => {
      const t0 = performance.now();
      const tick = (now) => {
        if (!alive()) return res();
        const k = Math.min(1, (now - t0) / Math.max(1, dur));
        draw(k);
        if (k < 1) requestAnimationFrame(tick);
        else res();
      };
      requestAnimationFrame(tick);
    });

    fp.animating = true;
    ta.readOnly = true;
    fp.el.classList.add('ai-edit');
    scrollToLine(baseLine);

    try {
      // Pha 1: Làm nổi bật đoạn code cũ rồi xoá dần từ cuối lên đầu
      if (oldPart.length && alive()) {
        hl.innerHTML = `${preHtml}<span class="ai-del-seg">${esc(oldPart)}</span>${sufHtml}`;
        await waitMs(320);
        const delDur = Math.min(850, Math.max(300, oldPart.length * 4));
        await runAnim(delDur, (k) => {
          const rem = Math.max(0, Math.round(oldPart.length * (1 - k)));
          const seg = oldPart.slice(0, rem);
          const curTxt = prefix + seg + suffix;
          ta.value = curTxt;
          syncLines(curTxt);
          hl.innerHTML = `${preHtml}${seg ? `<span class="ai-del-seg">${esc(seg)}</span>` : ''}<span class="ai-cur del"></span>${sufHtml}`;
          scrollToLine(baseLine + seg.split('\n').length - 1);
        });
      }

      // Pha 2: Gõ dần code mới với con trỏ neon xanh
      if (newPart.length && alive()) {
        const addDur = Math.min(1400, Math.max(420, newPart.length * 6));
        await runAnim(addDur, (k) => {
          const written = Math.round(newPart.length * k);
          const seg = newPart.slice(0, written);
          const curTxt = prefix + seg + suffix;
          ta.value = curTxt;
          syncLines(curTxt);
          hl.innerHTML = `${preHtml}<span class="ai-add-seg">${highlightCode(seg, path)}</span><span class="ai-cur add"></span>${sufHtml}`;
          scrollToLine(baseLine + seg.split('\n').length - 1);
        });
      }

      // Pha 3: Giữ highlight nhẹ đoạn vừa viết rồi hoàn tất (giữ nguyên orig là bản remote để hiện Revert / Push!)
      if (alive()) {
        const remoteOrig = fp.tab.orig !== undefined ? fp.tab.orig : (st.shas[path] ? before : '');
        fp.tab.orig = remoteOrig;
        fp.tab.text = after;
        fp.tab.localNew = !st.shas[path];
        ta.value = after;
        syncLines(after);
        if (newPart.length) {
          hl.innerHTML = `${preHtml}<span class="ai-add-seg">${highlightCode(newPart, path)}</span>${sufHtml}`;
          await waitMs(550);
        }
        if (alive()) {
          hl.innerHTML = highlightCode(after, path);
          const dirtyNow = isTabDirty(fp.tab);
          const stat = fp.el.querySelector('[data-stat]');
          if (stat) stat.textContent = `${after.split('\n').length}L · ${dirtyNow ? 'unpushed' : 'synced'}`;
          renderPushBar();
        }
      }
    } finally {
      ta.readOnly = false;
      fp.animating = false;
      st.work = { path, until: performance.now() + 2500 };
    }
  }
  $('#ws-openall').onclick = () => {
    [...$('#ws-files').querySelectorAll('.file')].map((e) => e.dataset.file).slice(0, 12).forEach(openFilePanel);
  };

  // ---------- file / tab ----------
  const IMG_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon', avif: 'image/avif' };
  async function fetchContent(path) {
    const draft = st.drafts.get(path);
    const mime = IMG_MIME[path.split('.').pop().toLowerCase()];
    if (draft && draft.op === 'upsert' && draft.isBase64) {
      const b64 = draft.content.replace(/\s/g, '');
      return { binary: true, size: Math.round((b64.length * 3) / 4), image: mime ? `data:${mime};base64,${b64}` : null, base64: b64, sha: null, localNew: !st.shas[path] };
    }
    const sha = st.shas[path] || (draft?.op === 'upsert' ? draft.blobSha : '');
    if (!sha) {
      if (draft && draft.op === 'upsert') {
        return { text: draft.content, orig: '', sha: null, binary: false, image: null, localNew: true };
      }
      throw new Error('File not found');
    }
    const localNew = !st.shas[path];
    const b = await gh(`${rp}/git/blobs/${sha}`);
    const cleanB64 = b.content.replace(/\s/g, '');
    if (mime) return { binary: true, size: b.size, image: `data:${mime};base64,${cleanB64}`, base64: cleanB64, sha, localNew }; // ảnh: hiển thị trực tiếp từ nội dung base64 của blob
    let text;
    try { text = b64dec(b.content); } catch { return { binary: true, image: null, base64: cleanB64, size: b.size, localNew }; }
    if (text.includes('\u0000')) return { binary: true, image: null, base64: cleanB64, size: b.size, localNew };
    if (draft && draft.op === 'upsert' && !draft.blobSha) {
      return { text: draft.content, orig: text, sha, binary: false, image: null, localNew };
    }
    return { text, orig: text, sha, binary: false, image: null, localNew };
  }

  async function openFile(path) {
    let tab = st.open.find((t) => t.path === path);
    if (!tab) {
      tab = { path, loading: true };
      st.open.push(tab);
    }
    st.active = path;
    renderTabs(); renderTree(); renderCode();
    if (tab.loading) {
      try { const data = await fetchContent(path); Object.assign(tab, data, { loading: false }); if (tab.orig === undefined) tab.orig = tab.text; } catch (e) { Object.assign(tab, { loading: false, error: e.message }); }
      if (st.active === path) renderCode();
    }
  }

  async function reloadFile(path) {
    const tab = st.open.find((t) => t.path === path);
    if (!tab) return;
    try { const data = await fetchContent(path); Object.assign(tab, data, { error: null }); if (tab.orig === undefined) tab.orig = tab.text; } catch (e) { tab.error = e.message; }
    if (st.active === path) renderCode();
    renderTabs();
  }

  function closeTab(path) {
    const i = st.open.findIndex((t) => t.path === path);
    st.open.splice(i, 1);
    if (st.active === path) st.active = st.open[Math.max(0, i - 1)]?.path || null;
    renderTabs(); renderCode(); renderTree();
  }

  function renderTabs() {
    const tabsEl = $('#ws-tabs');
    if (!tabsEl) return;
    tabsEl.innerHTML = st.open.map((t) => `<div class="tab ${t.path === st.active ? 'act' : ''} ${t.text !== t.orig ? 'dirty' : ''}" data-p="${esc(t.path)}"><span>${esc(t.path.split('/').pop())}</span><b data-x="${esc(t.path)}">×</b></div>`).join('');
    tabsEl.querySelectorAll('.tab').forEach((el) => (el.onclick = (e) => { if (e.target.dataset.x) closeTab(e.target.dataset.x); else { st.active = el.dataset.p; renderTabs(); renderCode(); renderTree(); } }));
  }

  function renderCode() {
    const bar = $('#ws-bar'), wrap = $('#ws-code');
    if (!bar || !wrap) return;
    const tab = st.open.find((t) => t.path === st.active);
    if (!tab) { bar.innerHTML = ''; wrap.innerHTML = '<div class="empty"></div>'; return; }
    if (tab.loading) { bar.innerHTML = ''; wrap.innerHTML = '<div class="empty">Loading...</div>'; return; }
    if (tab.error) { bar.innerHTML = ''; wrap.innerHTML = `<div class="empty err">${esc(tab.error)}</div>`; return; }
    if (tab.binary) { bar.innerHTML = `<span class="muted">${esc(tab.path)}</span>`; wrap.innerHTML = tab.image ? `<div class="imgview"><img src="${tab.image}" alt="${esc(tab.path)}" draggable="false"></div>` : `<div class="empty">Binary file (${tab.size} bytes), preview unavailable.</div>`; return; }
    const isDirty = isTabDirty(tab);
    bar.innerHTML = `<span class="muted grow" id="ws-stat">${esc(tab.path)} · ${tab.text.split('\n').length} lines · ${isDirty ? 'unpushed (IndexedDB)' : 'synced'}</span>
      <button type="button" id="ws-revert" ${isDirty ? '' : 'hidden'} ${pushing || !isDirty ? 'disabled' : ''}>${tab.localNew ? 'Delete draft' : 'Revert'}</button><button type="button" class="primary" id="ws-commit" ${isDirty ? '' : 'hidden'} ${pushing || !isDirty ? 'disabled' : ''}>Push</button>`;
    const lines = () => Array.from({ length: tab.text.split('\n').length }, (_, i) => i + 1).join('\n');
    wrap.innerHTML = `<pre class="ln" id="ws-ln">${lines()}</pre><textarea id="ws-ta" spellcheck="false" wrap="off"></textarea>`;
    if (st.revealed !== tab.path) { // mở file mới: code lộ ra từ trên xuống theo từng dòng
      st.revealed = tab.path;
      wrap.style.setProperty('--rd', `${Math.min(1.8, 0.35 + tab.text.split('\n').length * 0.012).toFixed(2)}s`);
      wrap.classList.remove('reveal'); void wrap.offsetWidth; wrap.classList.add('reveal');
      wrap.onanimationend = () => wrap.classList.remove('reveal');
    }
    const ta = $('#ws-ta'), ln = $('#ws-ln');
    ta.value = tab.text;
    ta.onscroll = () => (ln.scrollTop = ta.scrollTop);
    ta.oninput = () => {
      tab.text = ta.value; ln.textContent = lines();
      scheduleFileDraft(tab);
      const dirtyNow = isTabDirty(tab);
      $('#ws-stat').textContent = `${tab.path} · ${tab.text.split('\n').length} lines · ${dirtyNow ? 'unpushed (IndexedDB)' : 'synced'}`;
      const revEl = $('#ws-revert');
      if (revEl) { revEl.hidden = !dirtyNow; revEl.disabled = pushing || !dirtyNow; }
      const commitBtn = $('#ws-commit');
      if (commitBtn) { commitBtn.hidden = !dirtyNow; commitBtn.disabled = pushing || !dirtyNow; }
      renderTabs();
    };
    ta.onkeydown = (e) => {
      if (e.key === 'Tab') { e.preventDefault(); ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end'); ta.oninput(); }
    };
    $('#ws-revert').onclick = async () => {
      clearTimeout(draftTimers.get(tab.path));
      draftTimers.delete(tab.path);
      st.drafts.delete(tab.path);
      await deleteDraft(repoKey, st.branch, tab.path);
      rebuildFiles();
      renderPushBar();
      renderTree();
      if (tab.localNew) closeTab(tab.path);
      else { tab.text = tab.orig; renderCode(); renderTabs(); }
    };
    $('#ws-commit').onclick = () => pushAll();
  }

  // ---------- trạng thái workflow ----------
  async function refreshRun() {
    try {
      const j = await gh(`${rp}/actions/runs?per_page=1`);
      const w = j.workflow_runs[0];
      $('#ws-run').innerHTML = w ? `<span class="dot ${esc(w.conclusion || w.status)}"></span> <a target="_blank" rel="noopener" href="${esc(w.html_url)}">${esc(w.name)}: ${esc(w.conclusion || w.status)}</a>` : '';
    } catch { /* chưa có quyền / không có Actions */ }
  }

  // ---------- agent ----------
  let treeTimer;
  agent = mountAgent($('#ws-agent'), repo, gh, {
    getBranch: () => st.branch,
    setBranch: (n) => { switchBranch(n, { fromAgent: true }); loadBranches(); },
    onWork: (path) => { // mở các thư mục cha để thấy file, rồi nối HINO tới file đó
      if (!path || isKeepFile(path)) return;
      const ps = path.split('/'); for (let i = 1; i < ps.length; i++) st.open_dirs.add(ps.slice(0, i).join('/'));
      st.work = { path, until: performance.now() + 9000 };
      renderTree();
    },
    getContext: () => {
      const openList = st.multi ? [...filePanels.keys()] : (st.active ? [st.active] : []);
      return `Working branch: ${st.branch}${openList.length ? `; Open file panels on screen: ${openList.join(', ')}` : '; No file panels currently open'}`;
    },
    openFile: (path) => (st.multi ? openFilePanel(path) : openFile(path)),
    animateEdit: ({ path, before = '', after = '', signal } = {}) => animateAiEdit(path, before, after, signal),
    localListFiles: () => st.files.map((f) => f.path),
    localReadFile: (path) => readLocalFile(path),
    localStageWrite: (path, content) => stageLocalWrite(path, content),
    localStageMkdir: (dir) => stageLocalMkdir(dir),
    localStageDelete: (path) => stageLocalDelete(path),
    closeFile: (path) => {
      if (path === '*') [...filePanels.keys()].forEach(closeFilePanel);
      else { closeFilePanel(path); if (st.open.some((x) => x.path === path)) closeTab(path); }
    },
    onRename: (updated) => {
      rp = `/repos/${updated.full_name}`;
      repoKey = updated.full_name;
      const h1 = $('.ws-head h1');
      if (h1) h1.textContent = updated.full_name;
      document.title = `${updated.name} · HINO Git`;
    },
    onChange: async (path, kind, extra) => {
      if (kind === 'pr') { st.pr = extra; renderBranch(); return; }
      clearTimeout(treeTimer);
      treeTimer = setTimeout(async () => {
        await Promise.all([loadTree(), loadBranches()]);
        for (const t of st.open) if (t.path === path || !path) await reloadFile(t.path);
        for (const f of filePanels.values()) if ((f.tab.path === path || !path) && !f.animating) await loadPanel(f);
        refreshRun();
      }, 800);
      if (kind === 'mkdir' && path) {
        const ps = path.split('/');
        for (let i = 1; i <= ps.length; i++) st.open_dirs.add(ps.slice(0, i).join('/'));
      }
      if (kind === 'write' && !isKeepFile(path)) setTimeout(() => { if (!filePanels.has(path)) (st.multi ? openFilePanel(path) : openFile(path).then(() => reloadFile(path))); }, 1200); // hiện luôn code AI vừa sửa
      if (kind === 'delete') { const t = st.open.find((x) => x.path === path); if (t) closeTab(path); closeFilePanel(path); }
    },
  });

  // đường mạch nối từ lõi HINO tới dòng file đang thao tác (file HINO vừa đọc/ghi, hoặc file đang mở)
  const offIn = (el, anc) => { let x = 0, y = 0; for (let n = el; n && n !== anc; n = n.offsetParent) { x += n.offsetLeft; y += n.offsetTop; } return { x, y }; };
  let lastD = '', lastRow = null;
  const linkLoop = () => {
    if (closed) return;
    const tree = $('.ws-tree'), filesEl = $('#ws-files'), hubEl = $('#ws-wire-hub'), core = $('.hn-core'), svg = $('.ws-link');
    if (tree && filesEl && core && svg) {
      const now = performance.now();
      const path = st.work && now < st.work.until ? st.work.path : st.active;
      const row = path ? [...filesEl.querySelectorAll('.fn.file')].find((r) => r.dataset.file === path) : null;
      if (row !== lastRow) { lastRow?.classList.remove('touch'); row?.classList.add('touch'); lastRow = row; }
      let d = '';
      if (path) {
        const c = offIn(core, tree), cy = c.y + core.offsetHeight / 2;
        const f = offIn(filesEl, tree), W = tree.offsetWidth, gx = -12;
        let ry, endX;
        const rTop = row ? offIn(row, tree).y - filesEl.scrollTop + row.offsetHeight / 2 : -1;
        const rowInView = row && rTop >= f.y + 4 && rTop <= f.y + filesEl.clientHeight - 4;
        if (rowInView) {
          ry = rTop;
          const pad = parseFloat(row.style.paddingLeft) || 8;
          endX = Math.max(f.x + 2, f.x + pad - 3);
        } else if (hubEl && !hubEl.hidden) {
          const h = offIn(hubEl, tree);
          ry = h.y + hubEl.offsetHeight / 2;
          endX = Math.max(f.x + 2, h.x + 4);
        } else {
          ry = f.y + Math.max(6, filesEl.clientHeight - 6);
          endX = f.x + 6;
        }
        d = `M${c.x},${cy}H${gx}V${ry}H${endX}`;
        svg.setAttribute('viewBox', `0 0 ${W} ${tree.offsetHeight}`);
      }
      if (d !== lastD) { lastD = d; $('#ws-link-b').setAttribute('d', d); $('#ws-link-p').setAttribute('d', d); }
    }
    requestAnimationFrame(linkLoop);
  };
  requestAnimationFrame(linkLoop);

  // dây nối từ dòng file trong danh sách tới khung 3D của file đó (vẽ lớp phủ theo toạ độ màn hình, cập nhật mỗi khung hình)
  const NS = 'http://www.w3.org/2000/svg';
  const wires = document.createElementNS(NS, 'svg');
  wires.setAttribute('class', 'ws-wires');
  document.body.insertBefore(wires, document.getElementById('css3d') || null); // dây nằm DƯỚI các khung: khung che dây, dây không đè lên khung
  const stubs = document.createElementNS(NS, 'svg'); // đoạn ngắn từ dòng file tới mép khung FILES (nằm trên để thấy dây xuất phát từ file nào)
  stubs.setAttribute('class', 'ws-wires top');
  document.body.appendChild(stubs);
  const rng = document.createRange();
  // bo góc vát 45° cho dây (giống sơ đồ repo): cắt mỗi góc rẽ bằng một đoạn chéo
  function chamfer(pts0, K = 4) {
    let pts = pts0.filter((p, i) => i === 0 || Math.abs(p.x - pts0[i - 1].x) + Math.abs(p.y - pts0[i - 1].y) > 0.5);
    pts = pts.filter((p, i) => i === 0 || i === pts.length - 1 || !((pts[i - 1].x === p.x && p.x === pts[i + 1].x) || (pts[i - 1].y === p.y && p.y === pts[i + 1].y)));
    let d = 'M' + pts[0].x + ',' + pts[0].y;
    for (let i = 1; i < pts.length - 1; i++) {
      const a = pts[i - 1], b = pts[i], c = pts[i + 1];
      const l1 = Math.hypot(b.x - a.x, b.y - a.y), l2 = Math.hypot(c.x - b.x, c.y - b.y), k = Math.min(K, l1 / 2, l2 / 2);
      d += 'L' + (b.x - ((b.x - a.x) / l1) * k) + ',' + (b.y - ((b.y - a.y) / l1) * k) + 'L' + (b.x + ((c.x - b.x) / l2) * k) + ',' + (b.y + ((c.y - b.y) / l2) * k);
    }
    const e = pts[pts.length - 1];
    return d + 'L' + e.x + ',' + e.y;
  }
  // định tuyến dây vuông góc, tự tránh mọi khung: lưới Hanan quanh các khung + Dijkstra (phạt khi rẽ)
  // độ dài đoạn [x1,y1]-[x2,y2] (ngang/dọc) trùng với các đoạn dây khác đã vẽ: phạt để dây không chồng lên nhau
  function overlapLen(x1, y1, x2, y2, segs) {
    let sum = 0;
    for (const g of segs) {
      if (y1 === y2 && g[1] === g[3] && Math.abs(g[1] - y1) < 2) sum += Math.max(0, Math.min(Math.max(x1, x2), Math.max(g[0], g[2])) - Math.max(Math.min(x1, x2), Math.min(g[0], g[2])));
      else if (x1 === x2 && g[0] === g[2] && Math.abs(g[0] - x1) < 2) sum += Math.max(0, Math.min(Math.max(y1, y2), Math.max(g[1], g[3])) - Math.max(Math.min(y1, y2), Math.min(g[1], g[3])));
    }
    return sum;
  }
  function route(S, E, obs, used = []) {
    const uniq = (a) => { a.sort((p, q) => p - q); const o = []; for (const v of a) if (!o.length || v - o[o.length - 1] > 0.5) o.push(v); return o; };
    let xs = [S.x, E.x], ys = [S.y, E.y];
    for (const o of obs) { xs.push(o.l, o.r); ys.push(o.t, o.b); }
    xs = uniq(xs); ys = uniq(ys);
    const mid = (a) => { const o = []; for (let i = 0; i < a.length; i++) { o.push(a[i]); if (i + 1 < a.length) o.push((a[i] + a[i + 1]) / 2); } return o; };
    xs = mid(xs); ys = mid(ys);
    const nx = xs.length, ny = ys.length;
    const inside = (x, y) => obs.some((o) => x > o.l + 0.01 && x < o.r - 0.01 && y > o.t + 0.01 && y < o.b - 0.01);
    const blocked = new Uint8Array(nx * ny);
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) blocked[i * ny + j] = inside(xs[i], ys[j]) ? 1 : 0;
    const near = (a, v) => { let k = 0; for (let i = 1; i < a.length; i++) if (Math.abs(a[i] - v) < Math.abs(a[k] - v)) k = i; return k; };
    const si = near(xs, S.x), sj = near(ys, S.y), ei = near(xs, E.x), ej = near(ys, E.y);
    if (blocked[si * ny + sj] || blocked[ei * ny + ej]) return null;
    const DX = [1, -1, 0, 0], DY = [0, 0, 1, -1], TURN = 70;
    const dist = new Float64Array(nx * ny * 4).fill(Infinity), prev = new Int32Array(nx * ny * 4).fill(-1);
    const heap = []; // [cost, state]
    const push = (c, v) => { heap.push([c, v]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { let l = 2 * i + 1, r = l + 1, m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    const s0 = (si * ny + sj) * 4; dist[s0] = 0; push(0, s0);
    let goal = -1;
    while (heap.length) {
      const [c, v] = pop();
      if (c > dist[v]) continue;
      const d = v & 3, node = v >> 2, i = (node / ny) | 0, j = node % ny;
      if (i === ei && j === ej) { goal = v; break; }
      for (let nd = 0; nd < 4; nd++) {
        const ni = i + DX[nd], nj = j + DY[nd];
        if (ni < 0 || nj < 0 || ni >= nx || nj >= ny || blocked[ni * ny + nj]) continue;
        if (inside((xs[i] + xs[ni]) / 2, (ys[j] + ys[nj]) / 2)) continue;
        const nc = c + Math.abs(xs[ni] - xs[i]) + Math.abs(ys[nj] - ys[j]) + (nd !== d ? TURN : 0) + (used.length ? 4 * overlapLen(xs[i], ys[j], xs[ni], ys[nj], used) : 0);
        const nv = (ni * ny + nj) * 4 + nd;
        if (nc < dist[nv]) { dist[nv] = nc; prev[nv] = v; push(nc, nv); }
      }
    }
    if (goal < 0) return null;
    const pts = [];
    for (let v = goal; v >= 0; v = prev[v]) { const node = v >> 2; pts.push({ x: xs[(node / ny) | 0], y: ys[node % ny] }); }
    pts.reverse();
    return pts.filter((p, k) => k === 0 || k === pts.length - 1 || !((pts[k - 1].x === p.x && p.x === pts[k + 1].x) || (pts[k - 1].y === p.y && p.y === pts[k + 1].y)));
  }
  // rê chuột vào khung file, dòng file đã mở, hoặc chip ở khu vực nối chung: dây của file đó sáng lên
  let hoverPath = null;
  const onHover = (e) => {
    const t = e.target;
    const row = t?.closest?.('.fn.file');
    if (row) { hoverPath = row.dataset.file; return; }
    const chip = t?.closest?.('[data-hub-file]');
    if (chip) { hoverPath = chip.dataset.hubFile; return; }
    hoverPath = null;
    for (const fp of filePanels.values()) if (fp.el.contains(t)) { hoverPath = fp.tab.path; break; }
  };
  window.addEventListener('pointermove', onHover);
  window.addEventListener('pointerleave', () => { hoverPath = null; });
  let lastObs = [], lastMove = 0, lastHubSig = '';
  const wireLoop = () => {
    if (closed) { wires.remove(); stubs.remove(); return; }
    const filesEl = $('#ws-files'), hubEl = $('#ws-wire-hub');
    const on = sp.isActive() && filesEl;
    wires.style.display = stubs.style.display = on ? '' : 'none';
    if (on) {
      let fr = filesEl.getBoundingClientRect();
      const t0 = performance.now(), fcx = (fr.left + fr.right) / 2;
      const raw = els.map((e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; });
      const cur = raw.map((r) => ({ l: r.l - 5, r: r.r + 5, t: r.t - 5, b: r.b + 5 }));
      // chống rung: chỉ coi là "khung đã dịch" khi lệch từ 2px trở lên (đuôi nội suy camera/dưới-pixel không làm dây đổi đường liên tục)
      if (lastObs.length !== cur.length || cur.some((o, i) => Math.abs(o.l - lastObs[i].l) >= 2 || Math.abs(o.r - lastObs[i].r) >= 2 || Math.abs(o.t - lastObs[i].t) >= 2 || Math.abs(o.b - lastObs[i].b) >= 2)) { lastObs = cur; lastMove = t0; }
      const obs = lastObs;
      const sig = obs.map((o) => Math.round(o.l) + ',' + Math.round(o.t) + ',' + Math.round(o.r) + ',' + Math.round(o.b)).join(';');
      const reveal = (fp) => { fp.revealed = true; fp.wire && (fp.wire.style.strokeDasharray = fp.wire.style.strokeDashoffset = ''); fp.el.classList.remove('pn-wait'); fp.el.style.setProperty('--pd', '0s'); fp.el.classList.add('pn-in'); };
      // phân loại file đang hiện trong cây thư mục và file bị ẩn (do mở khung chat, cuộn danh sách, gập thư mục, hoặc lọc)
      const hiddenFps = [];
      for (const fp of filePanels.values()) {
        const row = fp.row?.isConnected ? fp.row : (fp.row = filesEl.querySelector('.fn.file[data-file="' + CSS.escape(fp.tab.path) + '"]'));
        const rr = row ? row.getBoundingClientRect() : null;
        const rMid = rr ? rr.top + rr.height / 2 : -1;
        fp.inView = !!(rr && rr.height > 0 && fr.height > 8 && rMid >= fr.top + 2 && rMid <= fr.bottom - 2);
        fp.rr = rr;
        if (!fp.inView) hiddenFps.push(fp);
      }
      if (hubEl) {
        const hubSig = hiddenFps.map((fp) => `${fp.tab.path}|${fp.color || ''}`).join('\n');
        if (hubSig !== lastHubSig) {
          lastHubSig = hubSig;
          hubEl.hidden = hiddenFps.length === 0;
          if (hiddenFps.length) {
            hubEl.innerHTML = `<span class="hub-lbl">◈ ${hiddenFps.length} hidden</span><div class="hub-chips">${hiddenFps.map((fp) => `<button type="button" class="hub-chip" data-hub-file="${esc(fp.tab.path)}" title="${esc(fp.tab.path)}" style="--hc:${fp.color || 'var(--ac)'}">${esc(fp.tab.path.split('/').pop())}</button>`).join('')}</div>`;
            hubEl.querySelectorAll('[data-hub-file]').forEach((btn) => {
              btn.onclick = (e) => {
                e.stopPropagation();
                const p = btn.dataset.hubFile;
                const target = filePanels.get(p);
                if (target) u.raisePanel(target.o);
                const ps = p.split('/');
                for (let i = 1; i < ps.length; i++) st.open_dirs.add(ps.slice(0, i).join('/'));
                renderTree();
                const r = filesEl.querySelector('.fn.file[data-file="' + CSS.escape(p) + '"]');
                r?.scrollIntoView({ block: 'nearest' });
              };
            });
          } else {
            hubEl.innerHTML = '';
          }
          fr = filesEl.getBoundingClientRect();
        }
      }
      const hr = hubEl && !hubEl.hidden ? hubEl.getBoundingClientRect() : null;
      const hubAnchor = hr && hr.height > 0 ? hr : { left: fr.left, right: fr.right, top: fr.bottom - 8, bottom: fr.bottom, height: 8 };
      // làn riêng cho từng dây ở mép danh sách: dây đi lên/xuống xếp làn sao cho không cắt nhau, không chạy chồng
      const pre = [];
      for (const fp of filePanels.values()) {
        const bar = fp.el.querySelector('.holo-bar');
        if (!bar) { fp.pre = null; continue; }
        const br = bar.getBoundingClientRect();
        const cx = (br.left + br.right) / 2, centered = Math.abs(cx - fcx) < fr.width * 0.75;
        const side = centered ? 1 : cx < fcx ? -1 : 1;
        const sy = fp.inView
          ? Math.max(fr.top + 4, Math.min(fr.bottom - 4, fp.rr.top + fp.rr.height / 2))
          : hubAnchor.top + hubAnchor.height / 2;
        const ty = br.top + br.height / 2;
        pre.push(fp.pre = { fp, side, centered, sy, ty, up: ty < sy });
      }
      for (const side of [-1, 1]) for (const up of [true, false]) {
        const g = pre.filter((q) => q.side === side && q.up === up).sort((a, b) => (up ? a.sy - b.sy : b.sy - a.sy));
        g.forEach((q, i) => { q.lane = (i * 2 + (up ? 0 : 1)) * 3; });
      }
      for (const fp of filePanels.values()) {
        if (!fp.revealed && t0 - fp.born > 3000) reveal(fp); // phòng khi không có dòng file để nối dây: vẫn hiện khung
        const w = fp.wire || (fp.wire = (() => { const p = document.createElementNS(NS, 'path'); p.setAttribute('class', 'lk-base wire'); wires.appendChild(p); return p; })());
        const bar = fp.el.querySelector('.holo-bar');
        if (!bar) { w.setAttribute('d', ''); fp.wdSet = ''; for (const k of ['stub', 'pulse', 'pulseStub']) if (fp[k]) fp[k].style.display = 'none'; continue; }
        const br = bar.getBoundingClientRect();
        const side = fp.pre?.side ?? ((br.left + br.right) / 2 < fcx ? -1 : 1); // khung nằm bên trái hay phải danh sách (khung ở cột giữa: đi mép phải)
        let lsx, lsy;
        if (fp.inView && fp.row && fp.rr) {
          rng.selectNodeContents(fp.row.querySelector('.fn-lbl') || fp.row);
          lsx = side > 0 ? Math.min(fr.right - 4, rng.getBoundingClientRect().right + 4) : fr.left + 4;
          lsy = Math.max(fr.top + 4, Math.min(fr.bottom - 4, fp.rr.top + fp.rr.height / 2));
        } else {
          lsx = side > 0 ? hubAnchor.right - 2 : hubAnchor.left + 2;
          lsy = hubAnchor.top + hubAnchor.height / 2;
        }
        const ltx = fp.pre?.centered ? (side > 0 ? br.right : br.left) : (side > 0 ? br.left : br.right), lty = br.top + br.height / 2;
        const live = [lsx, lsy, ltx, lty];
        // zoom/cuộn không gian = phép co giãn đồng dạng + tịnh tiến của toàn bộ bố cục: giữ nguyên TUYẾN dây đã định tuyến, chỉ biến đổi toạ độ (không đổi đường, không nhấp nháy khi zoom)
        let tpts = null; fp.tstrict = false;
        if (fp.ref && fp.rpts && raw.length === fp.ref.raw.length && fp.ref.fw > 0) {
          const a = fr.width / fp.ref.fw, bx = fr.left - a * fp.ref.fl, by = fr.top - a * fp.ref.ft, tol = 3;
          const ok = a > 0 && Math.abs(fr.height - a * fp.ref.fh) < tol && fp.ref.side === side
            && raw.every((o, i) => { const q = fp.ref.raw[i]; return Math.abs(a * q.l + bx - o.l) < tol && Math.abs(a * q.r + bx - o.r) < tol && Math.abs(a * q.t + by - o.t) < tol && Math.abs(a * q.b + by - o.b) < tol; })
            && fp.ref.ends.every((v, i) => Math.abs(a * v + (i % 2 ? by : bx) - live[i]) < tol);
          const T = () => fp.rpts.map((q) => ({ x: a * q.x + bx, y: a * q.y + by }));
          if (ok) { tpts = T(); fp.tstrict = true; }
          else if (a > 0 && t0 - Math.max(lastMove, fp.lm || 0) < 140) { // đang zoom/dịch camera nhưng chưa khớp tuyệt đối (camera xoay nhẹ khi nội suy): vẫn giữ TUYẾN cũ, chỉ ghim hai đầu vào đúng chỗ, không nhảy sang đường tạm
            tpts = T(); const n = tpts.length, r0 = fp.rpts;
            tpts[0] = { x: live[0], y: live[1] }; tpts[n - 1] = { x: live[2], y: live[3] };
            if (Math.abs(r0[0].y - r0[1].y) < 0.01) tpts[1].y = live[1];
            if (Math.abs(r0[n - 1].y - r0[n - 2].y) < 0.01) tpts[n - 2].y = live[3];
          }
        }
        if (!fp.held || tpts || fp.held.some((v, i) => Math.abs(v - live[i]) >= 2)) { fp.held = live; if (!tpts) fp.lm = t0; } // giữ toạ độ đã ổn định, bỏ qua lệch dưới 2px
        const [sx, sy, tx, ty] = fp.held;
        const moving = t0 - Math.max(lastMove, fp.lm || 0) < 140; // đang zoom/kéo: dùng đường nhanh, đứng yên rồi mới định tuyến tránh khung (mượt hơn)
        const lane = fp.pre?.lane || 0, ctr = fp.pre?.centered;
        const S = { x: side > 0 ? fr.right + 12 + lane : fr.left - 12 - lane, y: sy }, E = { x: ctr ? tx + side * 8 : tx - side * 8, y: ty };
        const key = sig + '|' + side + '|' + Math.round(sx) + ',' + Math.round(sy) + ',' + Math.round(tx) + ',' + Math.round(ty);
        const quickPts = [{ x: sx, y: sy }, { x: S.x, y: sy }, { x: S.x, y: ty }, { x: tx, y: ty }]; // đường vuông tức thời, luôn bám theo
        if (tpts) { fp.wd = chamfer(tpts); if (fp.tstrict) fp.wkey = key; }
        else if (fp.wkey !== key) {
          if (!moving) { // đứng yên: định tuyến tránh khung đúng một lần cho mỗi bố cục (không phụ thuộc thời gian khung hình nên không nhấp nháy giữa hai kiểu đường)
            fp.wkey = key;
            const used = [];
            for (const o of filePanels.values()) if (o !== fp && o.curPts) for (let k = 1; k < o.curPts.length; k++) used.push([o.curPts[k - 1].x, o.curPts[k - 1].y, o.curPts[k].x, o.curPts[k].y]);
            const pts = route(S, E, obs, used);
            const full = pts ? [{ x: sx, y: sy }, ...pts, { x: tx, y: ty }] : null;
            fp.wd = chamfer(full || quickPts);
            fp.rpts = full; fp.ref = full ? { raw: raw.map((o) => ({ ...o })), fl: fr.left, ft: fr.top, fw: fr.width, fh: fr.height, side, ends: [sx, sy, tx, ty] } : null;
          } else fp.wd = chamfer(quickPts);
        }
        fp.curPts = tpts || fp.rpts || quickPts;
        const st2 = fp.stub || (fp.stub = (() => { const p = document.createElementNS(NS, 'path'); p.setAttribute('class', 'lk-base wire'); stubs.appendChild(p); return p; })());
        let stubD = 'M' + sx + ',' + sy + 'H' + (side > 0 ? fr.right + 3 : fr.left - 3);
        if (fp.inView && fp.row && side > 0) {
          const acts = fp.row.querySelector('.dir-acts');
          if (acts && acts.offsetWidth > 0) {
            // Khi đang hover hiện nút (→ ×): ngắt đoạn dây qua vùng nút để dây không đè lên nút
            const ar = acts.getBoundingClientRect();
            const g1 = ar.left - 4, g2 = ar.right + 4;
            stubD = (sx < g1 ? 'M' + sx + ',' + sy + 'H' + g1 : '') + (g2 < fr.right + 3 ? 'M' + g2 + ',' + sy + 'H' + (fr.right + 3) : '');
          }
        }
        st2.setAttribute('d', stubD); st2.style.stroke = fp.color; st2.style.opacity = w.style.opacity || 1;
        { const mx = (sx + (side > 0 ? fr.right : fr.left)) / 2, hit = document.elementFromPoint(mx, sy); st2.style.display = hit && filesEl.parentElement?.contains(hit) ? '' : 'none'; } // khung khác che lên danh sách thì ẩn đoạn này, không vẽ đè
        if (fp.wdSet !== fp.wd) { fp.wdSet = fp.wd; w.setAttribute('d', fp.wd); }
        if (!fp.revealed && fp.wd) { // dây vẽ dần từ danh sách tới chỗ khung sẽ hiện; chạy xong khung mới xuất hiện
          fp.ds = fp.ds ?? t0;
          const k = Math.min(1, (t0 - fp.ds) / 650), L = w.getTotalLength();
          w.style.strokeDasharray = L + ' ' + L; w.style.strokeDashoffset = String(L * (1 - (1 - (1 - k) ** 3)));
          if (k >= 1) reveal(fp);
        }
        if (fp.wcSet !== fp.color) { fp.wcSet = fp.color; w.style.stroke = fp.color; }
        w.style.opacity = fp.inView ? 1 : 0.85;
        const hot = st.work?.path === fp.tab.path && performance.now() < st.work.until;
        const hl = hoverPath === fp.tab.path;
        w.classList.toggle('hl', hl); st2.classList.toggle('hl', hl);
        w.classList.toggle('hot', hot);
        fp.el.classList.toggle('ai-edit', hot); // khung file AI đang chỉnh sửa phát sáng nhấp nháy
        // hiệu ứng truyền điện: các xung sáng chạy dọc dây từ danh sách (HINO) tới khung file đang được AI sửa
        const mk = (svg, key) => fp[key] || (fp[key] = (() => { const p = document.createElementNS(NS, 'path'); p.setAttribute('class', 'wire-pulse'); svg.appendChild(p); return p; })());
        const pw = mk(wires, 'pulse'), ps = mk(stubs, 'pulseStub');
        for (const [p, d] of [[pw, fp.wd], [ps, st2.getAttribute('d')]]) {
          p.style.display = hot ? '' : 'none';
          if (hot) { if (p.getAttribute('d') !== d) p.setAttribute('d', d); p.style.stroke = '#eafff3'; }
        }
      }
    }
    requestAnimationFrame(wireLoop);
  };
  requestAnimationFrame(wireLoop);

  layout();
  // khung nhìn ban đầu luôn ôm giữa nội dung: tính lại sau khi trang ổn định và mỗi khi đổi kích thước cửa sổ
  const refitView = () => { if (!closed) { fitKey = ''; layout(); } };
  setTimeout(refitView, 700); setTimeout(refitView, 2200);
  window.addEventListener('resize', refitView);
  renderBranch();
  loadBranches();
  loadTree();
  refreshRun();
  return { close, activate: () => sp.activate(), deactivate: () => sp.deactivate(), isActive: () => sp.isActive() };
}
