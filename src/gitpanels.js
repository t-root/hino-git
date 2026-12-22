// Các hộp thoại quản lý Git / GitHub dùng chung phong cách HUD .holo và tương thích 100% với điều khiển tay (Hand Control):
// - Diff & Push Review (chọn push từng phần + xem diff từng file + nút AI tự sinh commit message)
// - Commit History (xem lịch sử commit, patch diff, khôi phục file về bản cũ vào IndexedDB)
// - Global Search (tìm kiếm nội dung toàn dự án)
// - GitHub Hub (Pull Requests / Issues / Actions logs)
// - Quick Open (Ctrl+P mở nhanh file)

import { diffLines, renderDiffHtml, generateCommitMessage } from './diff.js';
import { uiAlert, uiPrompt } from './modal.js';
import { encPath } from './gitkeep.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const b64dec = (s) => decodeURIComponent(escape(atob(s.replace(/\n/g, ''))));

function createDialog(title, bodyHtml, extraCls = '') {
  const bg = document.createElement('div');
  bg.className = 'hn-modal-bg';
  bg.innerHTML = `
    <div class="holo hn-modal hn-modal-lg ${extraCls}" role="dialog" aria-modal="true">
      <div class="holo-bar"><span>${esc(title)}</span><b class="grow"></b><b data-x style="cursor:pointer;padding:0 4px" title="Close">×</b></div>
      <div class="holo-body hn-modal-body">${bodyHtml}</div>
    </div>`;
  document.body.appendChild(bg);
  let onCloseCb = null;
  const close = () => {
    window.removeEventListener('keydown', onKey, true);
    bg.remove();
    onCloseCb?.();
  };
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  window.addEventListener('keydown', onKey, true);
  bg.addEventListener('pointerdown', (e) => { if (e.target === bg) close(); });
  bg.querySelector('[data-x]').onclick = close;
  return { bg, close, onClose: (fn) => { onCloseCb = fn; } };
}

// ---------- 1. Diff & Push Review Modal ----------
export function openPushReviewModal({ branch, items, defaultMsg, loadDiff }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => { if (settled) return; settled = true; dlg.close(); resolve(val); };
    const dlg = createDialog(`Review & Push → ${branch}`, `
      <div class="gp-split">
        <div class="gp-side hn-modal-scroll" id="gp-list"></div>
        <div class="gp-main hn-modal-scroll" id="gp-diff"><div class="muted" style="padding:10px">Select a file on the left to inspect diff.</div></div>
      </div>
      <div class="gp-msg-row">
        <input id="gp-msg" class="hn-modal-in" value="${esc(defaultMsg)}" placeholder="Commit message..." autocomplete="off" spellcheck="false" />
        <button type="button" id="gp-ai" title="Generate commit message with AI">✦ AI</button>
      </div>
      <div class="hn-modal-act">
        <span class="muted grow" id="gp-cnt"></span>
        <button type="button" id="gp-cancel">Cancel</button>
        <button type="button" class="primary" id="gp-go">Push Selected</button>
      </div>
    `);
    dlg.onClose(() => finish(null));

    const listEl = dlg.bg.querySelector('#gp-list');
    const diffEl = dlg.bg.querySelector('#gp-diff');
    const msgEl = dlg.bg.querySelector('#gp-msg');
    const aiBtn = dlg.bg.querySelector('#gp-ai');
    const goBtn = dlg.bg.querySelector('#gp-go');
    const cntEl = dlg.bg.querySelector('#gp-cnt');
    const selected = new Set(items.map((it) => it.path));
    let activePath = items[0]?.path || null;

    const syncCount = () => {
      cntEl.textContent = `${selected.size}/${items.length} selected`;
      goBtn.disabled = selected.size === 0;
      goBtn.textContent = `Push (${selected.size})`;
    };

    const showDiff = async (path) => {
      activePath = path;
      listEl.querySelectorAll('.gp-item').forEach((el) => el.classList.toggle('on', el.dataset.p === path));
      const it = items.find((x) => x.path === path);
      if (!it) return;
      diffEl.innerHTML = '<div class="muted" style="padding:10px">Loading diff...</div>';
      try {
        const res = await loadDiff(it);
        if (res.note) {
          diffEl.innerHTML = `<div class="muted" style="padding:10px">${esc(res.note)}</div>`;
        } else {
          diffEl.innerHTML = `<div class="df-head">${esc(it.label)} (${it.kind.toUpperCase()})</div>${renderDiffHtml(diffLines(res.oldText, res.newText))}`;
        }
      } catch (e) {
        diffEl.innerHTML = `<div class="err" style="padding:10px">${esc(e.message)}</div>`;
      }
    };

    listEl.innerHTML = items.map((it) => `
      <div class="gp-item${it.path === activePath ? ' on' : ''}" data-p="${esc(it.path)}">
        <input type="checkbox" data-chk="${esc(it.path)}" checked />
        <button type="button" class="gp-pick" data-pick="${esc(it.path)}"><em class="gp-tag ${it.kind}">${it.kind === 'add' ? 'A' : it.kind === 'del' ? 'D' : it.kind === 'dir' ? 'F' : 'M'}</em><span>${esc(it.label)}</span></button>
      </div>`).join('');

    listEl.querySelectorAll('[data-chk]').forEach((chk) => {
      chk.onchange = () => {
        if (chk.checked) selected.add(chk.dataset.chk);
        else selected.delete(chk.dataset.chk);
        syncCount();
      };
    });
    listEl.querySelectorAll('[data-pick]').forEach((btn) => {
      btn.onclick = () => showDiff(btn.dataset.pick);
    });

    aiBtn.onclick = async () => {
      const chosen = items.filter((it) => selected.has(it.path));
      if (!chosen.length) return;
      aiBtn.disabled = true; aiBtn.textContent = '...';
      try {
        const enriched = [];
        for (const it of chosen.slice(0, 10)) {
          let preview = '';
          try {
            const d = await loadDiff(it);
            if (!d.note) {
              const rows = diffLines(d.oldText, d.newText).filter((r) => r.type === 'add' || r.type === 'del').slice(0, 20);
              preview = rows.map((r) => `${r.type === 'add' ? '+' : '-'}${r.text}`).join('\n');
            }
          } catch { /* ignore */ }
          enriched.push({ kind: it.kind, label: it.label, preview });
        }
        msgEl.value = await generateCommitMessage(enriched);
      } catch (e) {
        await uiAlert('AI Commit Message', e.message);
      } finally {
        aiBtn.disabled = false; aiBtn.textContent = '✦ AI';
      }
    };

    dlg.bg.querySelector('#gp-cancel').onclick = () => finish(null);
    goBtn.onclick = () => finish({ message: msgEl.value.trim() || defaultMsg, selectedPaths: [...selected] });
    msgEl.onkeydown = (e) => { if (e.key === 'Enter' && selected.size) { e.preventDefault(); goBtn.click(); } };

    syncCount();
    if (activePath) showDiff(activePath);
    setTimeout(() => msgEl.focus(), 0);
  });
}

// ---------- 2. Commit History Modal ----------
export function openHistoryModal({ gh, rp, branch, onRestoreFile }) {
  const dlg = createDialog(`Commit History · ${branch}`, `
    <div class="gp-split">
      <div class="gp-side hn-modal-scroll" id="gh-commits"><div class="muted" style="padding:10px">Loading commits...</div></div>
      <div class="gp-main hn-modal-scroll" id="gh-detail"><div class="muted" style="padding:10px">Select a commit to inspect changed files and restore versions.</div></div>
    </div>
  `);
  const listEl = dlg.bg.querySelector('#gh-commits');
  const detEl = dlg.bg.querySelector('#gh-detail');

  const showCommit = async (sha) => {
    listEl.querySelectorAll('.gp-cbtn').forEach((b) => b.classList.toggle('on', b.dataset.sha === sha));
    detEl.innerHTML = '<div class="muted" style="padding:10px">Loading commit details...</div>';
    try {
      const c = await gh(`${rp}/commits/${encodeURIComponent(sha)}`);
      const files = c.files || [];
      detEl.innerHTML = `
        <div class="df-head"><b>${esc(c.commit.message.split('\n')[0])}</b><div class="muted">${esc(c.sha.slice(0, 7))} · ${esc(c.commit.author?.name || '')} · ${esc(c.commit.author?.date?.slice(0, 16).replace('T', ' ') || '')}</div></div>
        ${files.map((f) => `
          <div class="gp-cfile">
            <div class="gp-cfhead">
              <em class="gp-tag ${f.status === 'added' ? 'add' : f.status === 'removed' ? 'del' : 'mod'}">${esc(f.status[0].toUpperCase())}</em>
              <span class="grow">${esc(f.filename)}</span>
              <span class="muted">+${f.additions}/-${f.deletions}</span>
              ${f.status !== 'removed' ? `<button type="button" data-restore="${esc(f.filename)}" title="Restore this file version into IndexedDB">Restore</button>` : ''}
            </div>
            ${f.patch ? `<pre class="gp-patch">${esc(f.patch).split('\n').map((l) => `<span class="${l.startsWith('+') ? 'p-add' : l.startsWith('-') ? 'p-del' : l.startsWith('@@') ? 'p-hunk' : ''}">${l}</span>`).join('\n')}</pre>` : '<div class="muted" style="padding:4px 8px">No text patch.</div>'}
          </div>`).join('') || '<div class="muted" style="padding:10px">No files in this commit.</div>'}`;

      detEl.querySelectorAll('[data-restore]').forEach((btn) => {
        btn.onclick = async () => {
          const filePath = btn.dataset.restore;
          btn.disabled = true; btn.textContent = '...';
          try {
            const meta = await gh(`${rp}/contents/${encPath(filePath)}?ref=${encodeURIComponent(c.sha)}`);
            let content = '';
            if (meta.content) content = b64dec(meta.content);
            else if (meta.sha) { const b = await gh(`${rp}/git/blobs/${meta.sha}`); content = b64dec(b.content); }
            await onRestoreFile(filePath, content);
            btn.textContent = 'Staged ✓';
          } catch (e) {
            btn.disabled = false; btn.textContent = 'Restore';
            await uiAlert('Restore Failed', e.message);
          }
        };
      });
    } catch (e) {
      detEl.innerHTML = `<div class="err" style="padding:10px">${esc(e.message)}</div>`;
    }
  };

  gh(`${rp}/commits?sha=${encodeURIComponent(branch)}&per_page=30`).then((commits) => {
    if (!commits.length) { listEl.innerHTML = '<div class="muted" style="padding:10px">No commits yet.</div>'; return; }
    listEl.innerHTML = commits.map((c) => `
      <button type="button" class="gp-cbtn" data-sha="${esc(c.sha)}">
        <b>${esc(c.commit.message.split('\n')[0])}</b>
        <span class="muted">${esc(c.sha.slice(0, 7))} · ${esc(c.commit.author?.date?.slice(0, 10) || '')}</span>
      </button>`).join('');
    listEl.querySelectorAll('.gp-cbtn').forEach((b) => { b.onclick = () => showCommit(b.dataset.sha); });
    showCommit(commits[0].sha);
  }).catch((e) => {
    listEl.innerHTML = `<div class="err" style="padding:10px">${esc(e.message)}</div>`;
  });
}

// ---------- 3. Global Search Modal ----------
const BIN_EXT = /\.(png|jpe?g|gif|webp|ico|bmp|pdf|zip|gz|tar|7z|woff2?|ttf|otf|eot|mp[34]|mov|avi|wasm|task|bin|exe|dll|so|class|jar)$/i;
export function openGlobalSearchModal({ files, fetchText, onOpenFile }) {
  const dlg = createDialog('Search in Files', `
    <div class="gp-msg-row">
      <input id="gs-q" class="hn-modal-in" placeholder="Search text across project files..." autocomplete="off" spellcheck="false" />
      <button type="button" class="primary" id="gs-go">Search</button>
    </div>
    <div class="muted" id="gs-stat" style="font-size:11px"></div>
    <div class="gp-results hn-modal-scroll" id="gs-res"></div>
  `);
  const qEl = dlg.bg.querySelector('#gs-q');
  const goBtn = dlg.bg.querySelector('#gs-go');
  const statEl = dlg.bg.querySelector('#gs-stat');
  const resEl = dlg.bg.querySelector('#gs-res');
  let runId = 0;

  const doSearch = async () => {
    const q = qEl.value.trim();
    if (!q) return;
    const myId = ++runId;
    const needle = q.toLowerCase();
    const cand = files.filter((p) => !BIN_EXT.test(p)).slice(0, 200);
    resEl.innerHTML = '';
    statEl.textContent = `Scanning 0/${cand.length} files...`;
    let scanned = 0, hits = 0, idx = 0;
    const worker = async () => {
      while (idx < cand.length && hits < 150 && myId === runId) {
        const p = cand[idx++];
        let text = null;
        try { text = await fetchText(p); } catch { text = null; }
        scanned++;
        if (myId !== runId) return;
        statEl.textContent = `Scanned ${scanned}/${cand.length} files · ${hits} matches`;
        if (typeof text !== 'string') continue;
        const lines = text.split('\n');
        for (let i = 0; i < lines.length && hits < 150; i++) {
          if (lines[i].toLowerCase().includes(needle)) {
            hits++;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'gp-hit';
            btn.innerHTML = `<b>${esc(p)}:${i + 1}</b><span>${esc(lines[i].trim().slice(0, 140))}</span>`;
            btn.onclick = () => { dlg.close(); onOpenFile(p); };
            resEl.appendChild(btn);
          }
        }
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    if (myId === runId && hits === 0) resEl.innerHTML = '<div class="muted" style="padding:10px">No matches found.</div>';
  };

  goBtn.onclick = doSearch;
  qEl.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } };
  setTimeout(() => qEl.focus(), 0);
}

// ---------- 4. GitHub Hub Modal (PRs / Issues / Actions) ----------
export function openHubModal({ gh, rp, branch, defaultBranch, onPrCreated }) {
  const dlg = createDialog('GitHub Hub · PRs · Issues · Actions', `
    <div class="gp-tabs">
      <button type="button" class="gp-tab on" data-t="pr">Pull Requests</button>
      <button type="button" class="gp-tab" data-t="issue">Issues</button>
      <button type="button" class="gp-tab" data-t="actions">Actions</button>
      <span class="grow"></span>
      <button type="button" class="primary" id="hub-new">+ New PR</button>
    </div>
    <div class="gp-split">
      <div class="gp-side hn-modal-scroll" id="hub-list"></div>
      <div class="gp-main hn-modal-scroll" id="hub-det"></div>
    </div>
  `);
  const listEl = dlg.bg.querySelector('#hub-list');
  const detEl = dlg.bg.querySelector('#hub-det');
  const newBtn = dlg.bg.querySelector('#hub-new');
  let curTab = 'pr';

  const loadPRs = async () => {
    newBtn.hidden = false;
    newBtn.textContent = '+ New PR';
    newBtn.onclick = async () => {
      if (branch === defaultBranch) { await uiAlert('New Pull Request', `Switch to a non-default branch first (currently on ${branch}).`); return; }
      const title = await uiPrompt({ title: 'New Pull Request', message: `PR title (${branch} → ${defaultBranch}):`, placeholder: `Merge ${branch}` });
      if (!title?.trim()) return;
      try {
        const pr = await gh(`${rp}/pulls`, { method: 'POST', body: JSON.stringify({ title: title.trim(), head: branch, base: defaultBranch, body: '' }) });
        onPrCreated?.(pr.html_url);
        loadPRs();
      } catch (e) { await uiAlert('PR Error', e.message); }
    };
    listEl.innerHTML = '<div class="muted" style="padding:10px">Loading PRs...</div>';
    detEl.innerHTML = '<div class="muted" style="padding:10px">Select a Pull Request.</div>';
    try {
      const prs = await gh(`${rp}/pulls?state=open&per_page=25`);
      if (!prs.length) { listEl.innerHTML = '<div class="muted" style="padding:10px">No open Pull Requests.</div>'; return; }
      listEl.innerHTML = prs.map((p) => `<button type="button" class="gp-cbtn" data-n="${p.number}"><b>#${p.number} ${esc(p.title)}</b><span class="muted">${esc(p.head.ref)} → ${esc(p.base.ref)}</span></button>`).join('');
      const show = async (num) => {
        listEl.querySelectorAll('.gp-cbtn').forEach((b) => b.classList.toggle('on', Number(b.dataset.n) === num));
        detEl.innerHTML = '<div class="muted" style="padding:10px">Loading PR...</div>';
        const [pr, files] = await Promise.all([gh(`${rp}/pulls/${num}`), gh(`${rp}/pulls/${num}/files?per_page=30`)]);
        detEl.innerHTML = `
          <div class="df-head"><b>#${pr.number} ${esc(pr.title)}</b><div class="muted">${esc(pr.head.ref)} → ${esc(pr.base.ref)} · <a target="_blank" rel="noopener" href="${esc(pr.html_url)}">Open on GitHub</a></div>
          <div style="margin-top:8px;display:flex;gap:6px"><button type="button" class="primary" id="pr-merge">Squash &amp; Merge</button><button type="button" class="danger" id="pr-close">Close PR</button></div></div>
          ${pr.body ? `<pre class="gp-patch">${esc(pr.body)}</pre>` : ''}
          ${files.map((f) => `<div class="gp-cfile"><div class="gp-cfhead"><span class="grow">${esc(f.filename)}</span><span class="muted">+${f.additions}/-${f.deletions}</span></div>${f.patch ? `<pre class="gp-patch">${esc(f.patch.slice(0, 2000))}</pre>` : ''}</div>`).join('')}`;
        detEl.querySelector('#pr-merge').onclick = async () => {
          try { await gh(`${rp}/pulls/${num}/merge`, { method: 'PUT', body: JSON.stringify({ merge_method: 'squash' }) }); loadPRs(); } catch (e) { await uiAlert('Merge Failed', e.message); }
        };
        detEl.querySelector('#pr-close').onclick = async () => {
          try { await gh(`${rp}/pulls/${num}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed' }) }); loadPRs(); } catch (e) { await uiAlert('Close Failed', e.message); }
        };
      };
      listEl.querySelectorAll('.gp-cbtn').forEach((b) => { b.onclick = () => show(Number(b.dataset.n)); });
      show(prs[0].number);
    } catch (e) { listEl.innerHTML = `<div class="err" style="padding:10px">${esc(e.message)}</div>`; }
  };

  const loadIssues = async () => {
    newBtn.hidden = false;
    newBtn.textContent = '+ New Issue';
    newBtn.onclick = async () => {
      const title = await uiPrompt({ title: 'New Issue', message: 'Issue title:', placeholder: 'Bug or feature title...' });
      if (!title?.trim()) return;
      try { await gh(`${rp}/issues`, { method: 'POST', body: JSON.stringify({ title: title.trim(), body: '' }) }); loadIssues(); } catch (e) { await uiAlert('Issue Error', e.message); }
    };
    listEl.innerHTML = '<div class="muted" style="padding:10px">Loading issues...</div>';
    detEl.innerHTML = '<div class="muted" style="padding:10px">Select an issue.</div>';
    try {
      const list = (await gh(`${rp}/issues?state=open&per_page=25`)).filter((x) => !x.pull_request);
      if (!list.length) { listEl.innerHTML = '<div class="muted" style="padding:10px">No open issues.</div>'; return; }
      listEl.innerHTML = list.map((x) => `<button type="button" class="gp-cbtn" data-n="${x.number}"><b>#${x.number} ${esc(x.title)}</b><span class="muted">${esc(x.user?.login || '')} · ${esc(x.created_at?.slice(0, 10) || '')}</span></button>`).join('');
      const show = (x) => {
        listEl.querySelectorAll('.gp-cbtn').forEach((b) => b.classList.toggle('on', Number(b.dataset.n) === x.number));
        detEl.innerHTML = `
          <div class="df-head"><b>#${x.number} ${esc(x.title)}</b><div class="muted">${esc(x.user?.login || '')} · <a target="_blank" rel="noopener" href="${esc(x.html_url)}">Open on GitHub</a></div>
          <div style="margin-top:8px"><button type="button" class="danger" id="iss-close">Close Issue</button></div></div>
          <pre class="gp-patch">${esc(x.body || '(no description)')}</pre>`;
        detEl.querySelector('#iss-close').onclick = async () => {
          try { await gh(`${rp}/issues/${x.number}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed' }) }); loadIssues(); } catch (e) { await uiAlert('Close Failed', e.message); }
        };
      };
      listEl.querySelectorAll('.gp-cbtn').forEach((b, i) => { b.onclick = () => show(list[i]); });
      show(list[0]);
    } catch (e) { listEl.innerHTML = `<div class="err" style="padding:10px">${esc(e.message)}</div>`; }
  };

  const loadActions = async () => {
    newBtn.hidden = true;
    listEl.innerHTML = '<div class="muted" style="padding:10px">Loading workflow runs...</div>';
    detEl.innerHTML = '<div class="muted" style="padding:10px">Select a run to inspect jobs and logs.</div>';
    try {
      const runs = (await gh(`${rp}/actions/runs?per_page=15`)).workflow_runs || [];
      if (!runs.length) { listEl.innerHTML = '<div class="muted" style="padding:10px">No workflow runs.</div>'; return; }
      listEl.innerHTML = runs.map((w) => `<button type="button" class="gp-cbtn" data-id="${w.id}"><b><span class="dot ${esc(w.conclusion || w.status)}"></span> ${esc(w.name)}</b><span class="muted">${esc(w.head_branch)} · ${esc(w.conclusion || w.status)}</span></button>`).join('');
      const show = async (w) => {
        listEl.querySelectorAll('.gp-cbtn').forEach((b) => b.classList.toggle('on', Number(b.dataset.id) === w.id));
        detEl.innerHTML = '<div class="muted" style="padding:10px">Loading jobs...</div>';
        const jobs = (await gh(`${rp}/actions/runs/${w.id}/jobs`)).jobs || [];
        let html = `<div class="df-head"><b>${esc(w.name)} #${w.run_number}</b><div class="muted">${esc(w.head_branch)} · ${esc(w.conclusion || w.status)} · <a target="_blank" rel="noopener" href="${esc(w.html_url)}">GitHub</a></div></div>`;
        for (const jb of jobs) {
          html += `<div class="gp-cfile"><div class="gp-cfhead"><span class="dot ${esc(jb.conclusion || jb.status)}"></span><span class="grow">${esc(jb.name)}</span><span class="muted">${esc(jb.conclusion || jb.status)}</span></div><pre class="gp-patch">${(jb.steps || []).map((s) => `${s.number}. [${s.conclusion || s.status}] ${esc(s.name)}`).join('\n')}</pre></div>`;
        }
        detEl.innerHTML = html;
      };
      listEl.querySelectorAll('.gp-cbtn').forEach((b, i) => { b.onclick = () => show(runs[i]); });
      show(runs[0]);
    } catch (e) { listEl.innerHTML = `<div class="err" style="padding:10px">${esc(e.message)}</div>`; }
  };

  dlg.bg.querySelectorAll('.gp-tab').forEach((btn) => {
    btn.onclick = () => {
      curTab = btn.dataset.t;
      dlg.bg.querySelectorAll('.gp-tab').forEach((b) => b.classList.toggle('on', b === btn));
      if (curTab === 'pr') loadPRs();
      else if (curTab === 'issue') loadIssues();
      else loadActions();
    };
  });
  loadPRs();
}

// ---------- 5. Quick Open Modal (Ctrl+P) ----------
export function openQuickOpenModal({ paths, onPick }) {
  const dlg = createDialog('Quick Open File', `
    <input id="qo-in" class="hn-modal-in" placeholder="Type file name to open..." autocomplete="off" spellcheck="false" />
    <div class="gp-results hn-modal-scroll" id="qo-list"></div>
  `, 'hn-modal-md');
  const inp = dlg.bg.querySelector('#qo-in');
  const listEl = dlg.bg.querySelector('#qo-list');
  const render = () => {
    const q = inp.value.trim().toLowerCase();
    const hits = paths.filter((p) => !q || p.toLowerCase().includes(q)).slice(0, 60);
    listEl.innerHTML = hits.map((p) => `<button type="button" class="gp-hit" data-p="${esc(p)}"><b>${esc(p.split('/').pop())}</b><span>${esc(p)}</span></button>`).join('') || '<div class="muted" style="padding:10px">No matching files.</div>';
    listEl.querySelectorAll('.gp-hit').forEach((b) => { b.onclick = () => { dlg.close(); onPick(b.dataset.p); }; });
  };
  inp.oninput = render;
  inp.onkeydown = (e) => { if (e.key === 'Enter') { const first = listEl.querySelector('.gp-hit'); if (first) { e.preventDefault(); first.click(); } } };
  render();
  setTimeout(() => inp.focus(), 0);
}

// ---------- 6. Move / Rename Picker Modal (chọn thư mục đích từ danh sách, tối ưu cho cả chuột & điều khiển tay) ----------
export function openMoveModal({ title, currentPath, isDir = false, dirs = [] }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => { if (settled) return; settled = true; dlg.close(); resolve(val); };
    const slash = currentPath.lastIndexOf('/');
    const initParent = slash < 0 ? '' : currentPath.slice(0, slash);
    const initName = slash < 0 ? currentPath : currentPath.slice(slash + 1);
    const validDirs = dirs.filter((d) => !isDir || (d !== currentPath && !d.startsWith(currentPath + '/')));

    const dlg = createDialog(title, `
      <div class="muted" style="font-size:12px">Select destination folder for <b>${esc(currentPath)}</b>:</div>
      <div class="gp-results hn-modal-scroll" id="mv-dirs" style="max-height:260px"></div>
      <label class="muted" style="display:flex;flex-direction:column;gap:4px;font-size:12px">Name (optional rename)
        <input id="mv-name" class="hn-modal-in" value="${esc(initName)}" autocomplete="off" spellcheck="false" />
      </label>
      <div class="muted" id="mv-prev" style="font-size:11px"></div>
      <div class="hn-modal-act">
        <button type="button" id="mv-cancel">Cancel</button>
        <button type="button" class="primary" id="mv-go">Move</button>
      </div>
    `, 'hn-modal-md');
    dlg.onClose(() => finish(null));

    const listEl = dlg.bg.querySelector('#mv-dirs');
    const nameEl = dlg.bg.querySelector('#mv-name');
    const prevEl = dlg.bg.querySelector('#mv-prev');
    const goBtn = dlg.bg.querySelector('#mv-go');
    let pickedDir = initParent;

    const fullDest = () => {
      const n = nameEl.value.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      return pickedDir ? (n ? `${pickedDir}/${n}` : pickedDir) : n;
    };

    const sync = () => {
      const dest = fullDest();
      prevEl.textContent = dest ? `Destination: ${dest}` : 'Enter a valid name';
      goBtn.disabled = !dest || dest === currentPath;
      listEl.querySelectorAll('.gp-cbtn').forEach((b) => b.classList.toggle('on', b.dataset.d === pickedDir));
    };

    const opts = [{ d: '', label: '/ (root)', depth: 0 }, ...validDirs.map((d) => ({ d, label: d, depth: d.split('/').length }))];
    listEl.innerHTML = opts.map((o) => `
      <button type="button" class="gp-cbtn${o.d === pickedDir ? ' on' : ''}" data-d="${esc(o.d)}" style="padding-left:${10 + o.depth * 12}px">
        <b>${o.d === '' ? '/ (root)' : '▸ ' + esc(o.label)}</b>
      </button>`).join('');

    listEl.querySelectorAll('.gp-cbtn').forEach((btn) => {
      btn.onclick = () => { pickedDir = btn.dataset.d; sync(); };
      btn.ondblclick = () => { pickedDir = btn.dataset.d; const dest = fullDest(); if (dest && dest !== currentPath) finish(dest); };
    });

    nameEl.oninput = sync;
    nameEl.onkeydown = (e) => { if (e.key === 'Enter' && !goBtn.disabled) { e.preventDefault(); goBtn.click(); } };
    dlg.bg.querySelector('#mv-cancel').onclick = () => finish(null);
    goBtn.onclick = () => { const dest = fullDest(); if (dest && dest !== currentPath) finish(dest); };
    sync();
  });
}

// ---------- 7. Upload File / Folder Modal (Bước 1: chọn File hay Folder -> Bước 2: chọn thư mục đích -> gọi input.click() đồng bộ) ----------
export function openUploadModal({ dirs = [], onPick, onDrop }) {
  const dlg = createDialog('Upload to Repository', `
    <div id="up-step1">
      <div class="muted" style="font-size:12px;margin-bottom:10px">What do you want to upload?</div>
      <div class="gp-up-choices">
        <button type="button" class="primary" id="up-as-file">Upload File(s)</button>
        <button type="button" class="primary" id="up-as-dir">Upload Folder</button>
      </div>
    </div>
    <div id="up-step2" hidden style="display:flex;flex-direction:column;gap:10px;min-height:0">
      <div class="muted" id="up-lbl" style="font-size:12px"></div>
      <div class="gp-results hn-modal-scroll" id="up-dirs" style="max-height:220px"></div>
      <div class="gp-dropzone" id="up-drop">Drop files or folder here (no browser popup)</div>
      <div class="muted" id="up-prev" style="font-size:11px"></div>
      <div class="hn-modal-act">
        <button type="button" id="up-back">← Back</button>
        <span class="grow"></span>
        <button type="button" id="up-cancel">Cancel</button>
        <button type="button" class="primary" id="up-go">Choose</button>
      </div>
    </div>
  `, 'hn-modal-md');

  const s1 = dlg.bg.querySelector('#up-step1');
  const s2 = dlg.bg.querySelector('#up-step2');
  const lbl = dlg.bg.querySelector('#up-lbl');
  const listEl = dlg.bg.querySelector('#up-dirs');
  const dropEl = dlg.bg.querySelector('#up-drop');
  const prevEl = dlg.bg.querySelector('#up-prev');
  const goBtn = dlg.bg.querySelector('#up-go');
  let mode = 'file';
  let pickedDir = '';

  const opts = [{ d: '', label: '/ (root)', depth: 0 }, ...dirs.map((d) => ({ d, label: d, depth: d.split('/').length }))];
  listEl.innerHTML = opts.map((o) => `
    <button type="button" class="gp-cbtn${o.d === '' ? ' on' : ''}" data-d="${esc(o.d)}" style="padding-left:${10 + o.depth * 12}px">
      <b>${o.d === '' ? '/ (root)' : '▸ ' + esc(o.label)}</b>
    </button>`).join('');

  const sync = () => {
    prevEl.textContent = `Destination: ${pickedDir ? pickedDir + '/' : '/ (root)'}`;
    listEl.querySelectorAll('.gp-cbtn').forEach((b) => b.classList.toggle('on', b.dataset.d === pickedDir));
  };
  listEl.querySelectorAll('.gp-cbtn').forEach((btn) => {
    btn.onclick = () => { pickedDir = btn.dataset.d; sync(); };
  });

  if (dropEl && onDrop) {
    dropEl.ondragover = (e) => { e.preventDefault(); dropEl.classList.add('on'); };
    dropEl.ondragleave = () => dropEl.classList.remove('on');
    dropEl.ondrop = (e) => {
      e.preventDefault();
      dropEl.classList.remove('on');
      const dest = pickedDir;
      dlg.close();
      onDrop(e.dataTransfer, dest);
    };
  }

  const showStep2 = (kind) => {
    mode = kind;
    s1.hidden = true;
    s2.hidden = false;
    lbl.textContent = kind === 'dir' ? 'Select destination folder for the uploaded folder:' : 'Select destination folder for the uploaded file(s):';
    goBtn.textContent = kind === 'dir' ? 'Choose Folder...' : 'Choose File(s)...';
    sync();
  };

  dlg.bg.querySelector('#up-as-file').onclick = () => showStep2('file');
  dlg.bg.querySelector('#up-as-dir').onclick = () => showStep2('dir');
  dlg.bg.querySelector('#up-back').onclick = () => { s2.hidden = true; s1.hidden = false; };
  dlg.bg.querySelector('#up-cancel').onclick = () => dlg.close();
  goBtn.onclick = () => {
    const dest = pickedDir, kind = mode;
    dlg.close();
    // Gọi đồng bộ ngay trong click handler để trình duyệt luôn cho phép mở hộp thoại chọn file/thư mục của OS
    onPick(kind, dest);
  };
}
