// HINO: chat với AI (mặc định Google AI Studio / Gemini, hỗ trợ cả Anthropic Claude) để đọc / sửa / commit code trực tiếp lên repo GitHub (chạy hoàn toàn ở trình duyệt)
import { getAiKey, saveAiKeyToGit, syncKeysFromGitWithPassword, isVaultSyncNeeded } from './vault.js';
import { getProvider, getProviderInfo, getModel, isAuto, setAuto, isVoice, getCfg } from './aiconfig.js';
import { uiPrompt } from './modal.js';
import { KEEP_FILE, isKeepFile, normalizeRepoPath, cleanupAncestorGitkeeps } from './gitkeep.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const b64enc = (s) => btoa(unescape(encodeURIComponent(s)));
const b64dec = (s) => decodeURIComponent(escape(atob(s.replace(/\n/g, ''))));

const TOOLS = [
  { name: 'list_files', description: 'Liệt kê đường dẫn file trong repo (nhánh làm việc hiện tại). Có thể lọc theo thư mục bằng "dir".', input_schema: { type: 'object', properties: { dir: { type: 'string', description: 'Chỉ liệt kê file dưới thư mục này, ví dụ "src/"' } } } },
  { name: 'read_file', description: 'Đọc nội dung một file text. Có thể đọc một đoạn bằng start_line/end_line (khi đó mỗi dòng được đánh số). Nên đọc đoạn thay vì cả file lớn.', input_schema: { type: 'object', properties: { path: { type: 'string' }, start_line: { type: 'number' }, end_line: { type: 'number' } }, required: ['path'] } },
  { name: 'open_file', description: 'Mở khung hiển thị/soạn thảo 3D của một file ngay trên màn hình workspace. Luôn gọi công cụ này khi người dùng bảo "mở file ...".', input_schema: { type: 'object', properties: { path: { type: 'string', description: 'Đường dẫn file trong repo, ví dụ run.py' } }, required: ['path'] } },
  { name: 'close_file', description: 'Đóng khung 3D của một file đang mở trên màn hình (hoặc all=true để đóng hết).', input_schema: { type: 'object', properties: { path: { type: 'string' }, all: { type: 'boolean', description: 'Đóng tất cả khung file đang mở' } } } },
  { name: 'search_files', description: 'Tìm trong repo: target="content" (mặc định) tìm chuỗi/regex trong nội dung file, trả về path:dòng: nội dung; target="path" tìm theo tên đường dẫn.', input_schema: { type: 'object', properties: { pattern: { type: 'string' }, regex: { type: 'boolean', description: 'Coi pattern là regex (mặc định false)' }, case_sensitive: { type: 'boolean' }, target: { type: 'string', enum: ['content', 'path'] }, dir: { type: 'string', description: 'Chỉ tìm dưới thư mục này' } }, required: ['pattern'] } },
  { name: 'edit_file', description: 'Sửa một đoạn trong file có sẵn bằng cách thay old_string bằng new_string rồi commit. old_string phải khớp CHÍNH XÁC (kể cả khoảng trắng) và duy nhất trong file, trừ khi replace_all=true. Ưu tiên dùng công cụ này thay vì write_file khi chỉ sửa một phần.', input_schema: { type: 'object', properties: { path: { type: 'string' }, old_string: { type: 'string' }, new_string: { type: 'string' }, replace_all: { type: 'boolean' }, message: { type: 'string', description: 'Commit message' } }, required: ['path', 'old_string', 'new_string', 'message'] } },
  { name: 'write_file', description: 'Tạo mới hoặc ghi đè TOÀN BỘ một file rồi commit. Dùng cho file mới hoặc khi viết lại gần hết file; sửa một phần thì dùng edit_file. Luôn gửi toàn bộ nội dung file.', input_schema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' }, message: { type: 'string', description: 'Commit message' } }, required: ['path', 'content', 'message'] } },
  { name: 'create_folder', description: 'Tạo một thư mục trống mới trên repo (tự động xử lý cơ chế Git để push hợp lệ và dọn file ảo khi thư mục cha có nội dung mới).', input_schema: { type: 'object', properties: { path: { type: 'string', description: 'Đường dẫn thư mục, ví dụ src/components' }, message: { type: 'string', description: 'Commit message (tuỳ chọn)' } }, required: ['path'] } },
  { name: 'delete_file', description: 'Xoá một file và commit. Cần người dùng duyệt.', input_schema: { type: 'object', properties: { path: { type: 'string' }, message: { type: 'string' } }, required: ['path', 'message'] } },
  { name: 'list_commits', description: 'Xem các commit gần nhất.', input_schema: { type: 'object', properties: { limit: { type: 'number' }, branch: { type: 'string', description: 'Tên nhánh (mặc định nhánh hiện tại)' } } } },
  { name: 'get_commit', description: 'Xem chi tiết 1 commit cụ thể (tác giả, thông điệp, danh sách file sửa và diff).', input_schema: { type: 'object', properties: { sha: { type: 'string', description: 'SHA commit (đầy đủ hoặc rút gọn)' } }, required: ['sha'] } },
  { name: 'list_branches', description: 'Liệt kê toàn bộ các nhánh (branches) của repo trên GitHub.', input_schema: { type: 'object', properties: {} } },
  { name: 'create_branch', description: 'Tạo một nhánh mới trên GitHub từ nhánh gốc (mặc định từ nhánh hiện tại). Cần người dùng duyệt.', input_schema: { type: 'object', properties: { branch: { type: 'string', description: 'Tên nhánh mới' }, from: { type: 'string', description: 'Nhánh gốc (mặc định nhánh hiện tại)' }, switch_to: { type: 'boolean', description: 'Chuyển sang làm việc trên nhánh mới (mặc định true)' } }, required: ['branch'] } },
  { name: 'switch_branch', description: 'Chuyển nhánh làm việc hiện tại của workspace/agent sang một nhánh có sẵn.', input_schema: { type: 'object', properties: { branch: { type: 'string', description: 'Tên nhánh cần chuyển tới' } }, required: ['branch'] } },
  { name: 'compare_branches', description: 'So sánh 2 nhánh (số commit hơn/kém, danh sách file thay đổi).', input_schema: { type: 'object', properties: { base: { type: 'string', description: 'Nhánh gốc (mặc định nhánh mặc định)' }, head: { type: 'string', description: 'Nhánh so sánh (mặc định nhánh hiện tại)' } } } },
  { name: 'get_repo_info', description: 'Xem thông tin tổng quan của repo (mô tả, nhánh mặc định, private/public, ngôn ngữ, số issue mở, cập nhật gần nhất).', input_schema: { type: 'object', properties: {} } },
  { name: 'update_repo_settings', description: 'Cập nhật thiết lập repo trên GitHub, bao gồm ĐỔI TÊN repo (name), mô tả (description), homepage, private/public, nhánh mặc định (default_branch), tự xoá nhánh sau khi merge PR. Cần người dùng duyệt.', input_schema: { type: 'object', properties: { name: { type: 'string', description: 'Tên mới của repo (đổi tên repo trên GitHub)' }, description: { type: 'string' }, homepage: { type: 'string' }, private: { type: 'boolean' }, default_branch: { type: 'string' }, delete_branch_on_merge: { type: 'boolean' } } } },
  { name: 'list_languages', description: 'Xem tỷ lệ ngôn ngữ lập trình trong repo.', input_schema: { type: 'object', properties: {} } },
  { name: 'list_contributors', description: 'Xem danh sách người đóng góp (contributors) và số commit.', input_schema: { type: 'object', properties: {} } },
  { name: 'list_tags', description: 'Liệt kê các git tag của repo.', input_schema: { type: 'object', properties: { limit: { type: 'number' } } } },
  { name: 'list_releases', description: 'Liệt kê các bản phát hành (Releases) của repo.', input_schema: { type: 'object', properties: { limit: { type: 'number' } } } },
  { name: 'create_release', description: 'Tạo một GitHub Release mới (tự tạo tag nếu chưa có). Cần người dùng duyệt.', input_schema: { type: 'object', properties: { tag_name: { type: 'string', description: 'Ví dụ v1.0.0' }, name: { type: 'string', description: 'Tiêu đề bản phát hành' }, body: { type: 'string', description: 'Ghi chú thay đổi (markdown)' }, target_commitish: { type: 'string', description: 'Nhánh đích (mặc định nhánh hiện tại)' }, draft: { type: 'boolean' }, prerelease: { type: 'boolean' } }, required: ['tag_name'] } },
  { name: 'list_issues', description: 'Liệt kê các GitHub Issues của repo.', input_schema: { type: 'object', properties: { state: { type: 'string', enum: ['open', 'closed', 'all'], description: 'Mặc định open' }, limit: { type: 'number' } } } },
  { name: 'create_issue', description: 'Tạo một GitHub Issue mới. Cần người dùng duyệt.', input_schema: { type: 'object', properties: { title: { type: 'string' }, body: { type: 'string' } }, required: ['title'] } },
  { name: 'close_issue', description: 'Đóng một GitHub Issue (có thể kèm bình luận). Cần người dùng duyệt.', input_schema: { type: 'object', properties: { issue_number: { type: 'number' }, comment: { type: 'string' } }, required: ['issue_number'] } },
  { name: 'open_pull_request', description: 'Mở Pull Request từ nhánh làm việc của agent vào nhánh mặc định. Gọi khi đã sửa xong. Cần người dùng duyệt.', input_schema: { type: 'object', properties: { title: { type: 'string' }, body: { type: 'string', description: 'Mô tả thay đổi (markdown)' } }, required: ['title'] } },
  { name: 'list_pull_requests', description: 'Liệt kê các Pull Request đang mở trong repo (số PR, tiêu đề, nhánh head → base).', input_schema: { type: 'object', properties: { state: { type: 'string', enum: ['open', 'closed', 'all'], description: 'Mặc định open' } } } },
  { name: 'get_pull_request', description: 'Xem chi tiết 1 Pull Request (mô tả, trạng thái merge, danh sách file thay đổi và diff).', input_schema: { type: 'object', properties: { pull_number: { type: 'number' } }, required: ['pull_number'] } },
  { name: 'comment_pr_or_issue', description: 'Gửi bình luận vào một Pull Request hoặc Issue. Cần người dùng duyệt.', input_schema: { type: 'object', properties: { number: { type: 'number', description: 'Số PR hoặc Issue' }, body: { type: 'string' } }, required: ['number', 'body'] } },
  { name: 'merge_pull_request', description: 'Merge một Pull Request vào nhánh đích trên GitHub (có thể tự xoá nhánh nguồn sau khi merge). Cần người dùng duyệt.', input_schema: { type: 'object', properties: { pull_number: { type: 'number', description: 'Số thứ tự PR, ví dụ 1' }, merge_method: { type: 'string', enum: ['merge', 'squash', 'rebase'], description: 'Mặc định squash' }, delete_branch: { type: 'boolean', description: 'Xoá nhánh head sau khi merge (mặc định true)' } }, required: ['pull_number'] } },
  { name: 'close_pull_request', description: 'Đóng một Pull Request mà không merge. Cần người dùng duyệt.', input_schema: { type: 'object', properties: { pull_number: { type: 'number' } }, required: ['pull_number'] } },
  { name: 'delete_branch', description: 'Xoá một nhánh trên GitHub (không được xoá nhánh mặc định). Cần người dùng duyệt.', input_schema: { type: 'object', properties: { branch: { type: 'string', description: 'Tên nhánh cần xoá, ví dụ agent/abc123' } }, required: ['branch'] } },
  { name: 'list_workflows', description: 'Liệt kê tất cả workflow GitHub Actions của repo (tên, đường dẫn file, trạng thái).', input_schema: { type: 'object', properties: {} } },
  { name: 'latest_runs', description: 'Xem các lần chạy GitHub Actions gần nhất (id, trạng thái).', input_schema: { type: 'object', properties: { limit: { type: 'number' } } } },
  { name: 'run_logs', description: 'Xem các job/step của một run và log cuối của job bị lỗi. Dùng để kiểm tra build/test sau khi push.', input_schema: { type: 'object', properties: { run_id: { type: 'number' } }, required: ['run_id'] } },
  { name: 'run_workflow', description: 'Chạy tay một workflow GitHub Actions (workflow_dispatch) trên nhánh làm việc. Cần người dùng duyệt.', input_schema: { type: 'object', properties: { workflow: { type: 'string', description: 'Tên file, ví dụ deploy.yml' } }, required: ['workflow'] } },
  { name: 'rerun_workflow', description: 'Chạy lại một lần chạy GitHub Actions (run_id). Cần người dùng duyệt.', input_schema: { type: 'object', properties: { run_id: { type: 'number' } }, required: ['run_id'] } },
  { name: 'cancel_workflow', description: 'Huỷ một lần chạy GitHub Actions đang chạy. Cần người dùng duyệt.', input_schema: { type: 'object', properties: { run_id: { type: 'number' } }, required: ['run_id'] } },
];
// công cụ bị tắt trong thiết lập AI thì không gửi cho AI
const WORKFLOW_TOOLS = ['run_workflow', 'rerun_workflow', 'cancel_workflow', 'open_pull_request', 'merge_pull_request', 'close_pull_request', 'comment_pr_or_issue', 'delete_branch', 'create_branch', 'create_issue', 'close_issue', 'create_release', 'update_repo_settings'];
const toolsFor = (cfg) => TOOLS.filter((t) => !(t.name === 'delete_file' && !cfg.allowDelete) && !(WORKFLOW_TOOLS.includes(t.name) && !cfg.allowWorkflow));
const sleep = (ms, signal) => new Promise((res, rej) => { const id = setTimeout(res, ms); signal?.addEventListener('abort', () => { clearTimeout(id); rej(new DOMException('Đã dừng', 'AbortError')); }, { once: true }); });
const BINARY_EXT = /\.(png|jpe?g|gif|webp|ico|bmp|pdf|zip|gz|tar|7z|woff2?|ttf|otf|eot|mp[34]|mov|avi|wasm|task|bin|exe|dll|so|class|jar)$/i;

const ICO_MIC = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><path d="M12 17v5M8 22h8"/></svg>';
const ICO_SEND = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2L11 13"/><path d="M22 2L15 22l-4-9-9-4z"/></svg>';
const ICO_STOP = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>';

// host: phần tử chứa khung chat; hooks: { onChange(path, kind), getContext() => string, autoApprove() => bool }
import { createHinoMini } from './hinomini.js';
export function mountAgent(host, repo, gh, hooks = {}) {
  const root = document.createElement('div');
  root.className = 'agent';
  root.innerHTML = `
    <div class="hn-hud">
      <div class="hn-head">
        <div class="hn-core"></div>
        <div class="hn-title"><b>H.I.N.O</b><span><span id="hn-repo">${esc(repo.full_name)}</span> · <em id="hn-br">${esc(hooks.getBranch?.() || repo.default_branch)}</em></span></div>
        <button type="button" id="hn-auto" class="hn-autobtn" title="AUTO: allow HINO to execute actions without asking for approval">AUTO</button>
      </div>
      <div class="hn-msgs" id="hn-msgs"></div>
      <form class="hn-in" id="hn-form">
        <textarea id="hn-text" rows="2" placeholder="Command HINO..."></textarea>
        <button type="button" id="hn-mic" class="hn-icobtn" title="Speak a command" aria-label="Mic">${ICO_MIC}</button>
        <button class="primary hn-icobtn" id="hn-send" title="Send" aria-label="Send">${ICO_SEND}</button>
      </form>
    </div>`;
  host.appendChild(root);
  // khung chat mặc định thu gọn: chỉ còn dòng H.I.N.O và ô nhập; khi ô nhập được focus thì khung tin nhắn mới hiện, rời focus (và không đang chạy) thì thu lại
  root.querySelector('.hn-core')?.appendChild(createHinoMini(44)); // HINO giống bản gốc ở trang chủ (lõi đường cong điện trong vỏ lục giác)
  root.classList.add('collapsed'); root.querySelectorAll('.hn-msgs,.hn-head').forEach((n) => { n.tabIndex = -1; n.style.outline = 'none'; }); // bấm vào vùng tin nhắn vẫn tính là đang ở trong khung chat
  root.addEventListener('focusin', () => root.classList.remove('collapsed'));
  root.addEventListener('focusout', () => setTimeout(() => { if (!busy && !root.contains(document.activeElement)) root.classList.add('collapsed'); }, 150));

  const msgsEl = root.querySelector('#hn-msgs');
  const textEl = root.querySelector('#hn-text');
  const brEl = root.querySelector('#hn-br');
  const syncBrLabel = () => { if (brEl) brEl.textContent = cur(); };
  const autoBtn = root.querySelector('#hn-auto');
  const syncAutoBtn = () => {
    const on = isAuto();
    autoBtn.classList.toggle('on', on);
    autoBtn.title = on ? 'AUTO is ON: HINO acts without asking for approval (click to disable)' : 'AUTO is OFF (click to enable auto-approval)';
  };
  syncAutoBtn();
  autoBtn.onclick = () => setAuto(!isAuto());
  window.addEventListener('hg-auto', syncAutoBtn);

  // Giọng nói: Web Speech API có sẵn trong trình duyệt (không cần server)
  const micEl = root.querySelector('#hn-mic');
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null;
  const stopSpeak = () => window.speechSynthesis?.cancel();
  const speak = (t) => {
    if (!isVoice() || !window.speechSynthesis) return;
    const clean = t.replace(/```[\s\S]*?```/g, ' (code block) ').replace(/[`*#>_]/g, '').trim();
    if (!clean) return;
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = 'en-US';
    const v = speechSynthesis.getVoices().find((x) => x.lang.toLowerCase().startsWith('en'));
    if (v) u.voice = v;
    speechSynthesis.speak(u);
  };
  if (!SR) micEl.style.display = 'none';
  else {
    micEl.onclick = () => {
      if (rec) { rec.stop(); return; }
      stopSpeak();
      rec = new SR();
      rec.lang = 'en-US';
      rec.interimResults = true;
      rec.continuous = false;
      let finalText = '';
      micEl.title = 'Listening... (click to stop)';
      micEl.classList.add('on');
      rec.onresult = (e) => {
        let interim = '';
        finalText = '';
        for (const r of e.results) (r.isFinal ? (finalText += r[0].transcript) : (interim += r[0].transcript));
        textEl.value = finalText + interim;
      };
      rec.onerror = (e) => { if (e.error !== 'no-speech' && e.error !== 'aborted') addMsg('hn-err', esc('Mic: ' + e.error)); };
      rec.onend = () => {
        rec = null;
        micEl.title = 'Speak a command';
        micEl.classList.remove('on');
        if (finalText.trim()) send(); // nói xong tự gửi
      };
      rec.start();
    };
  }

  const history = [];
  let busy = false, ctrl = null;
  let lastTaskText = '', stayOnDefault = false;
  let repoPath = `/repos/${repo.full_name}`;
  const repoEl = root.querySelector('#hn-repo');
  const cur = () => hooks.getBranch?.() || repo.default_branch;
  const sendBtn = root.querySelector('#hn-send');

  function suggestBranchName(text) {
    const slug = String(text || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/gi, 'd')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36)
      .replace(/-+$/, '');
    const suffix = Date.now().toString(36).slice(-4);
    return slug ? `task/${slug}-${suffix}` : `task/${Date.now().toString(36)}`;
  }

  function askCreateBranch(suggested, baseBranch) {
    root.classList.remove('collapsed');
    return new Promise((resolve) => {
      const d = addMsg('hn-ask', `
        <b>Create branch for this task?</b>
        <div class="hn-br-ask">
          <span class="muted">Currently on default branch <code>${esc(baseBranch)}</code>. Do you want to create a separate task branch?</span>
          <input type="text" data-br-name value="${esc(suggested)}" spellcheck="false" />
          <div class="hn-br-acts">
            <button type="button" class="primary" data-create>Create branch</button>
            <button type="button" data-stay>Commit to ${esc(baseBranch)}</button>
            <button type="button" class="danger" data-cancel>Cancel</button>
          </div>
        </div>`);
      const inp = d.querySelector('[data-br-name]');
      const finish = (res) => {
        d.querySelectorAll('button, input').forEach((el) => (el.disabled = true));
        resolve(res);
      };
      const submitCreate = () => {
        const name = String(inp.value || '').trim().replace(/\s+/g, '-').replace(/^\/+|\/+$/g, '');
        if (!name) { inp.focus(); return; }
        finish({ action: 'create', branch: name });
      };
      d.querySelector('[data-create]').onclick = submitCreate;
      inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); submitCreate(); } };
      d.querySelector('[data-stay]').onclick = () => finish({ action: 'stay' });
      d.querySelector('[data-cancel]').onclick = () => finish({ action: 'cancel' });
      if (ctrl?.signal) {
        const onAbort = () => finish({ action: 'cancel' });
        if (ctrl.signal.aborted) onAbort();
        else ctrl.signal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }

  // Khi đang ở nhánh mặc định: tuỳ thiết lập sẽ hỏi người dùng có muốn tạo nhánh riêng cho task không, hoặc tự tạo, hoặc commit thẳng
  async function ensureBranch() {
    const mode = getCfg().workBranch;
    if (cur() !== repo.default_branch || mode === 'default' || stayOnDefault) return true;
    let base;
    try { base = await gh(`${repoPath}/git/ref/heads/${encodeURIComponent(repo.default_branch)}`); } catch (e) {
      if (/^(404|409)\b/.test(e.message)) return true; // repo trống chưa có commit đầu tiên: commit thẳng vào nhánh mặc định
      throw e;
    }
    const suggested = suggestBranchName(lastTaskText);
    let name = suggested;
    if (mode !== 'auto' && !isAuto()) {
      const choice = await askCreateBranch(suggested, repo.default_branch);
      if (choice.action === 'cancel') return false;
      if (choice.action === 'stay') {
        stayOnDefault = true;
        addMsg('hn-tool', `Continuing directly on ${esc(repo.default_branch)}`);
        return true;
      }
      name = choice.branch;
    }
    await gh(`${repoPath}/git/refs`, { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${name}`, sha: base.object.sha }) });
    hooks.setBranch?.(name);
    addMsg('hn-tool', `Created branch ${esc(name)}`);
    return true;
  }

  function buildSystem(cfg) {
    const ask = cfg.approveWrites && !isAuto() ? 'Mỗi thay đổi ghi/sửa/xoá/chạy workflow/mở PR đều cần người dùng duyệt' : 'Ghi/sửa/tạo/xoá file được lưu vào repo local trên trình duyệt (IndexedDB) để người dùng xem diff, Revert hoặc bấm Push lên GitHub; xoá file/chạy workflow/mở PR (nếu được bật) có thể cần người dùng duyệt';
    const branch = cfg.workBranch === 'default'
      ? `Làm việc thẳng trên nhánh "${cur()}" (không tạo nhánh riêng).`
      : cfg.workBranch === 'auto'
        ? 'Lần ghi đầu tiên (khi đang ở nhánh mặc định) tự tạo nhánh task/…; khi sửa xong hãy nhắc người dùng Push (và có thể gọi open_pull_request sau khi đã push).'
        : 'Lần ghi đầu tiên khi đang ở nhánh mặc định sẽ hỏi người dùng có muốn tạo nhánh riêng cho task hay làm thẳng trên nhánh mặc định; mọi thay đổi file được lưu vào repo local (IndexedDB) để người dùng tự bấm Push hoặc Revert.';
    return `Bạn là HINO, trợ lý lập trình trong ứng dụng HINO Git, làm việc trên repo GitHub "${repo.full_name}" (nhánh mặc định "${repo.default_branch}", nhánh làm việc HIỆN TẠI là "${cur()}" — luôn dùng và trả lời theo nhánh hiện tại này vì người dùng có thể đổi nhánh trực tiếp trên giao diện bất cứ lúc nào). Trả lời bằng tiếng Việt, ngắn gọn.
Làm việc như một agent lập trình: tự khám phá cấu trúc repo (list_files, search_files), đọc code liên quan trước khi sửa (read_file, ưu tiên đọc theo đoạn với start_line/end_line), không bịa nội dung file chưa đọc. Khi chỉ sửa một phần hãy dùng edit_file (old_string phải khớp chính xác và duy nhất — đọc lại đoạn đó ngay trước khi sửa); chỉ dùng write_file cho file mới hoặc viết lại gần hết file, và khi đó gửi toàn bộ nội dung. Có thể sửa nhiều file trong một lượt.
${branch} ${ask}; nếu bị từ chối thì dừng và hỏi lại. Sau khi người dùng Push, có thể dùng latest_runs/run_logs để kiểm tra build và tự sửa nếu lỗi. Trình duyệt không có shell nên "chạy" nghĩa là kích hoạt GitHub Actions.${cfg.extra.trim() ? `\n\nChỉ dẫn riêng của người dùng:\n${cfg.extra.trim()}` : ''}`;
  }

  async function askKey(force) {
    const p = getProviderInfo();
    if (!p) throw new Error('No AI provider configured. Open HINO Menu → AI to add one.');
    const pid = p.id;
    if (!force && isVaultSyncNeeded()) {
      try { await syncKeysFromGitWithPassword(); } catch { /* người dùng huỷ hoặc lỗi: dùng key hiện có / hỏi nhập mới */ }
    }
    let k = (!force && getAiKey(pid)) || '';
    if (!k || force) {
      const v = await uiPrompt({
        title: p.name,
        message: `Enter ${p.keyLabel} (will be encrypted with your login password & pushed to Git):`,
        link: p.keyUrl ? { href: p.keyUrl, text: 'Get API key' } : null,
        placeholder: p.keyPlaceholder,
        password: true,
      });
      k = (v || '').trim();
      if (!k) return '';
      try {
        const res = await saveAiKeyToGit(pid, k, p.name);
        if (!res?.ok) return '';
      } catch (e) {
        addMsg('hn-err', esc(e?.message || String(e)));
        return '';
      }
    }
    return k;
  }

  function addMsg(cls, html) {
    const d = document.createElement('div');
    d.className = `hn-msg ${cls}`;
    d.innerHTML = html;
    msgsEl.appendChild(d);
    msgsEl.scrollTop = msgsEl.scrollHeight;
    return d;
  }
  const fmt = (t) => esc(t)
    .replace(/```(\w*)\n([\s\S]*?)```/g, (_, l, c) => `<pre><code>${c}</code></pre>`)
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a target="_blank" rel="noopener" href="$2">$1</a>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/\n/g, '<br>');

  function approve(title, detail) {
    if (isAuto()) { addMsg('hn-tool', `Auto-approved: ${esc(title)}`); return Promise.resolve(true); }
    return new Promise((resolve) => {
      const d = addMsg('hn-ask', `<b>Approval required:</b> ${esc(title)}<pre>${esc(detail.length > 3000 ? detail.slice(0, 3000) + '\n…(truncated)' : detail)}</pre>
        <button class="primary" data-ok>Approve</button> <button class="primary" data-auto title="Enable auto-approval for future actions">Auto-approve all</button> <button class="danger" data-no>Reject</button>`);
      const done = (v) => { d.querySelectorAll('button').forEach((b) => (b.disabled = true)); resolve(v); };
      d.querySelector('[data-ok]').onclick = () => done(true);
      d.querySelector('[data-auto]').onclick = () => { setAuto(true); done(true); };
      d.querySelector('[data-no]').onclick = () => done(false);
    });
  }
  // ghi/sửa file: chỉ hỏi khi bật "hỏi duyệt trước khi ghi" trong thiết lập AI
  const approveWrite = (title, detail) => (getCfg().approveWrites ? approve(title, detail) : Promise.resolve(true));

  // ---------- đọc repo: cây file + nội dung (nhớ đệm theo sha) ----------
  const blobCache = new Map(); // sha -> text | null (nhị phân)
  async function treeBlobs() {
    const t = await gh(`${repoPath}/git/trees/${encodeURIComponent(cur())}?recursive=1`);
    return t.tree.filter((x) => x.type === 'blob');
  }
  async function blobText(b) {
    if (blobCache.has(b.sha)) return blobCache.get(b.sha);
    let txt = null;
    try {
      const j = await gh(`${repoPath}/git/blobs/${b.sha}`);
      const raw = atob(j.content.replace(/\n/g, ''));
      if (!raw.includes('\0')) txt = b64dec(j.content);
    } catch { /* không đọc được thì coi như bỏ qua */ }
    blobCache.set(b.sha, txt);
    return txt;
  }
  async function readText(path) {
    if (hooks.localReadFile) {
      const local = await hooks.localReadFile(path);
      if (local) {
        if (local.deleted) throw new Error(`File "${path}" đã bị đánh dấu xoá ở bản local.`);
        if (local.binary) return { binary: true };
        return { text: local.text, sha: local.sha || '', local: !!local.local };
      }
    }
    const f = await gh(`${repoPath}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(cur())}`);
    if (Array.isArray(f)) return { dir: f.map((x) => x.path) };
    let text;
    try { text = f.content ? b64dec(f.content) : (await blobText({ sha: f.sha })); } catch { text = null; }
    if (text == null) return { binary: true };
    return { text, sha: f.sha };
  }
  const cap = (t, n) => (t.length > n ? `${t.slice(0, n)}\n…(cắt bớt, còn ${t.length - n} ký tự)` : t);
  const enc = (path) => path.split('/').map(encodeURIComponent).join('/');

  async function runTool(name, input) {
    const cfg = getCfg();
    if (input?.path && !isKeepFile(input.path)) hooks.onWork?.(input.path); // báo cho panel FILES biết HINO đang thao tác file nào
    const log = (t) => addMsg('hn-tool', `${esc(t)}`);
    switch (name) {
      case 'list_files': {
        log(`Liệt kê file${input.dir ? ` trong ${input.dir}` : ''}`);
        const dir = (input.dir || '').replace(/^\/+/, '');
        const all = hooks.localListFiles ? hooks.localListFiles() : (await treeBlobs()).map((x) => x.path);
        const real = all.filter((p) => !isKeepFile(p));
        const emptyDirs = all
          .filter((p) => isKeepFile(p) && p !== KEEP_FILE)
          .map((p) => p.slice(0, -KEEP_FILE.length))
          .filter((d) => !real.some((r) => r.startsWith(d)));
        const files = [...real, ...emptyDirs].sort().filter((p) => !dir || p.startsWith(dir));
        return files.slice(0, cfg.listLimit).join('\n') + (files.length > cfg.listLimit ? `\n…còn ${files.length - cfg.listLimit} mục (dùng "dir" để thu hẹp)` : '') || 'Không có file nào.';
      }
      case 'read_file': {
        const range = input.start_line || input.end_line;
        log(`Đọc ${input.path}${range ? ` (dòng ${input.start_line || 1}–${input.end_line || 'cuối'})` : ''}`);
        const r = await readText(input.path);
        if (r.dir) return `Đây là thư mục: ${r.dir.join(', ')}`;
        if (r.binary) return 'File nhị phân, không đọc được.';
        if (range) {
          const lines = r.text.split('\n'), a = Math.max(1, input.start_line || 1), b = Math.min(lines.length, input.end_line || lines.length);
          return cap(`(tổng ${lines.length} dòng)\n` + lines.slice(a - 1, b).map((l, i) => `${a + i}\t${l}`).join('\n'), cfg.readLimit);
        }
        return cap(r.text, cfg.readLimit) + (r.text.length > cfg.readLimit ? '\n(dùng start_line/end_line để đọc phần còn lại)' : '');
      }
      case 'open_file': {
        const blobs = (await treeBlobs()).filter((b) => !isKeepFile(b.path));
        const q = String(input.path || '').trim();
        const hit = blobs.find((b) => b.path === q) || blobs.find((b) => b.path.toLowerCase() === q.toLowerCase()) || blobs.find((b) => b.path.toLowerCase().endsWith('/' + q.toLowerCase()));
        if (!hit) return `Không tìm thấy file "${q}" trên nhánh ${cur()}.`;
        log(`Mở khung ${hit.path}`);
        hooks.onWork?.(hit.path);
        hooks.openFile?.(hit.path);
        return `Đã mở khung file ${hit.path} trên màn hình.`;
      }
      case 'close_file': {
        if (input.all) {
          log('Đóng toàn bộ khung file');
          hooks.closeFile?.('*');
          return 'Đã đóng tất cả các khung file đang mở.';
        }
        const q = String(input.path || '').trim();
        if (!q) return 'Thiếu đường dẫn file cần đóng.';
        log(`Đóng khung ${q}`);
        hooks.closeFile?.(q);
        return `Đã đóng khung file ${q}.`;
      }
      case 'search_files': {
        const pat = String(input.pattern ?? '');
        log(`Tìm "${pat}"${input.target === 'path' ? ' trong tên file' : ''}`);
        let re;
        try { re = input.regex ? new RegExp(pat, input.case_sensitive ? '' : 'i') : null; } catch (e) { return `Regex không hợp lệ: ${e.message}`; }
        const hit = (line) => (re ? re.test(line) : input.case_sensitive ? line.includes(pat) : line.toLowerCase().includes(pat.toLowerCase()));
        const dir = (input.dir || '').replace(/^\/+/, '');
        const blobs = (await treeBlobs()).filter((x) => !isKeepFile(x.path) && (!dir || x.path.startsWith(dir)));
        if (input.target === 'path') { const m = blobs.map((x) => x.path).filter(hit); return m.slice(0, cfg.listLimit).join('\n') || 'Không khớp.'; }
        const cand = blobs.filter((x) => !BINARY_EXT.test(x.path) && (x.size ?? 0) <= 300000).slice(0, cfg.searchFiles);
        const out = []; let scanned = 0, i = 0;
        const worker = async () => {
          while (i < cand.length && out.length < cfg.searchLimit && !ctrl?.signal.aborted) {
            const b = cand[i++];
            const txt = await blobText(b); scanned++;
            if (txt == null) continue;
            const lines = txt.split('\n');
            for (let n = 0; n < lines.length && out.length < cfg.searchLimit; n++) if (hit(lines[n])) out.push(`${b.path}:${n + 1}: ${lines[n].trim().slice(0, 200)}`);
          }
        };
        await Promise.all(Array.from({ length: 6 }, worker));
        const more = blobs.length > cand.length ? `\n(chỉ quét ${cand.length}/${blobs.length} file; thu hẹp bằng "dir" hoặc tăng giới hạn trong thiết lập AI)` : '';
        return (out.join('\n') || 'Không khớp.') + (out.length >= cfg.searchLimit ? `\n…đạt giới hạn ${cfg.searchLimit} dòng` : '') + more;
      }
      case 'edit_file': {
        const r = await readText(input.path);
        if (r.dir || r.binary) return 'Không sửa được: đây là thư mục hoặc file nhị phân.';
        const old = String(input.old_string ?? ''), neu = String(input.new_string ?? '');
        if (!old) return 'old_string rỗng. Hãy dùng write_file để tạo/ghi đè cả file.';
        if (old === neu) return 'old_string và new_string giống nhau, không có gì để sửa.';
        const count = r.text.split(old).length - 1;
        if (count === 0) return 'Không tìm thấy old_string trong file. Đọc lại đoạn cần sửa (read_file) rồi chép chính xác, kể cả khoảng trắng/thụt dòng.';
        if (count > 1 && !input.replace_all) return `old_string xuất hiện ${count} lần. Hãy thêm ngữ cảnh xung quanh để duy nhất, hoặc đặt replace_all=true.`;
        const next = input.replace_all ? r.text.split(old).join(neu) : r.text.replace(old, () => neu);
        if (!(await approveWrite(`Sửa ${input.path}`, `Commit: ${input.message}\n\n--- cũ\n${old}\n+++ mới\n${neu}`))) return 'Người dùng từ chối.';
        if (!(await ensureBranch())) return 'Người dùng huỷ thao tác ghi.';
        if (hooks.localStageWrite) {
          log(`Sửa local: ${input.path} (${count} chỗ)`);
          await hooks.animateEdit?.({ path: input.path, before: r.text, after: next, signal: ctrl?.signal });
          const stRes = await hooks.localStageWrite(input.path, next);
          log(`Đã lưu vào repo local (${stRes.status === 'clean' ? 'không đổi so với GitHub' : 'chờ Push'})`);
          return stRes.status === 'clean'
            ? `Đã sửa ${count} chỗ (nội dung trùng bản trên GitHub).`
            : `Đã sửa ${count} chỗ và lưu vào repo local (IndexedDB). Người dùng có thể xem diff, Revert hoặc bấm Push để đẩy lên nhánh ${cur()}.`;
        }
        log(`Tự động push: ${input.message} → ${input.path} (${count} chỗ)`);
        const f = await readText(input.path); // lấy sha đúng của nhánh làm việc (có thể vừa tạo)
        const [w] = await Promise.all([
          gh(`${repoPath}/contents/${enc(input.path)}`, { method: 'PUT', body: JSON.stringify({ message: input.message, content: b64enc(next), branch: cur(), sha: f.sha }) }),
          hooks.animateEdit?.({ path: input.path, before: r.text, after: next, signal: ctrl?.signal }),
        ]);
        log(`Đã commit ${w.commit.sha.slice(0, 7)}`);
        hooks.onChange?.(input.path, 'write');
        return `Đã sửa ${count} chỗ, commit ${w.commit.sha}`;
      }
      case 'write_file': {
        if (!(await approveWrite(`Ghi ${input.path}`, `Commit: ${input.message}\n\n${input.content}`))) return 'Người dùng từ chối.';
        if (!(await ensureBranch())) return 'Người dùng huỷ thao tác ghi.';
        let sha, prevText = '';
        try {
          const prev = await readText(input.path);
          if (!prev.dir && !prev.binary) { sha = prev.sha; prevText = prev.text || ''; }
        } catch { /* file mới */ }
        if (hooks.localStageWrite) {
          log(`Ghi local: ${input.path}`);
          if (!isKeepFile(input.path)) await hooks.animateEdit?.({ path: input.path, before: prevText, after: String(input.content ?? ''), signal: ctrl?.signal });
          const stRes = await hooks.localStageWrite(input.path, String(input.content ?? ''));
          log(`Đã lưu vào repo local (${stRes.status === 'clean' ? 'không đổi so với GitHub' : 'chờ Push'})`);
          return stRes.status === 'clean'
            ? `Nội dung ${input.path} trùng bản trên GitHub.`
            : `Đã ghi ${input.path} vào repo local (IndexedDB). Người dùng có thể xem diff, Revert hoặc bấm Push để đẩy lên nhánh ${cur()}.`;
        }
        log(`Tự động push: ${input.message} → ${input.path}`);
        const [r] = await Promise.all([
          gh(`${repoPath}/contents/${enc(input.path)}`, { method: 'PUT', body: JSON.stringify({ message: input.message, content: b64enc(input.content), branch: cur(), sha }) }),
          !isKeepFile(input.path) ? hooks.animateEdit?.({ path: input.path, before: prevText, after: String(input.content ?? ''), signal: ctrl?.signal }) : null,
        ]);
        if (!isKeepFile(input.path)) await cleanupAncestorGitkeeps(gh, repoPath, cur(), input.path);
        log(`Đã commit ${r.commit.sha.slice(0, 7)}`);
        hooks.onChange?.(input.path, 'write');
        return `Đã commit ${r.commit.sha}`;
      }
      case 'create_folder': {
        const dir = normalizeRepoPath(input.path);
        if (!dir) return 'Đường dẫn thư mục không hợp lệ.';
        const msg = input.message || `Create folder ${dir}`;
        if (!(await approveWrite(`Tạo thư mục ${dir}`, `Commit: ${msg}`))) return 'Người dùng từ chối.';
        if (!(await ensureBranch())) return 'Người dùng huỷ thao tác ghi.';
        if (hooks.localStageMkdir) {
          log(`Tạo thư mục local: ${dir}`);
          await hooks.localStageMkdir(dir);
          return `Đã tạo thư mục ${dir} ở repo local (chờ Push).`;
        }
        log(`Tạo thư mục ${dir}`);
        const keepPath = `${dir}/${KEEP_FILE}`;
        let sha;
        try { sha = (await gh(`${repoPath}/contents/${enc(keepPath)}?ref=${encodeURIComponent(cur())}`)).sha; } catch { /* thư mục mới */ }
        const r = await gh(`${repoPath}/contents/${enc(keepPath)}`, { method: 'PUT', body: JSON.stringify({ message: msg, content: b64enc(''), branch: cur(), sha }) });
        await cleanupAncestorGitkeeps(gh, repoPath, cur(), dir);
        log(`Đã tạo thư mục ${dir} (${r.commit.sha.slice(0, 7)})`);
        hooks.onChange?.(dir, 'mkdir');
        return `Đã tạo thư mục ${dir}, commit ${r.commit.sha}`;
      }
      case 'delete_file': {
        if (!cfg.allowDelete) return 'Xoá file đang bị tắt trong thiết lập AI.';
        if (!(await approve(`Xoá ${input.path}`, `Commit: ${input.message}`))) return 'Người dùng từ chối.';
        if (!(await ensureBranch())) return 'Người dùng huỷ thao tác ghi.';
        if (hooks.localStageDelete) {
          log(`Xoá local: ${input.path}`);
          await hooks.localStageDelete(input.path);
          return `Đã đánh dấu xoá ${input.path} ở repo local (chờ Push).`;
        }
        const f = await gh(`${repoPath}/contents/${enc(input.path)}?ref=${encodeURIComponent(cur())}`);
        const r = await gh(`${repoPath}/contents/${enc(input.path)}`, { method: 'DELETE', body: JSON.stringify({ message: input.message, sha: f.sha, branch: cur() }) });
        log(`Đã xoá, commit ${r.commit.sha.slice(0, 7)}`);
        hooks.onChange?.(input.path, 'delete');
        return `Đã xoá, commit ${r.commit.sha}`;
      }
      case 'list_commits': {
        log('Xem commit');
        const br = input.branch || cur();
        const c = await gh(`${repoPath}/commits?sha=${encodeURIComponent(br)}&per_page=${Math.min(input.limit || 15, 50)}`);
        return c.map((x) => `${x.sha.slice(0, 7)} ${x.commit.author?.date?.slice(0, 10)} ${x.commit.message.split('\n')[0]}`).join('\n');
      }
      case 'get_commit': {
        const sha = String(input.sha || '').trim();
        log(`Xem commit ${sha.slice(0, 7)}`);
        const c = await gh(`${repoPath}/commits/${encodeURIComponent(sha)}`);
        const files = (c.files || []).slice(0, 25).map((f) => `== [${f.status}] ${f.filename} (+${f.additions}/-${f.deletions})\n${(f.patch || '').slice(0, 1200)}`).join('\n');
        return `Commit ${c.sha.slice(0, 7)} · ${c.commit.author?.name || ''} · ${c.commit.author?.date || ''}\n${c.commit.message}\n\n${cap(files, cfg.readLimit)}`;
      }
      case 'list_branches': {
        log('Liệt kê nhánh');
        const bs = await gh(`${repoPath}/branches?per_page=100`);
        return `Tổng ${bs.length} nhánh:\n` + bs.map((b) => `- ${b.name}${b.name === repo.default_branch ? ' [mặc định]' : ''}${b.name === cur() ? ' [đang làm việc]' : ''}${b.protected ? ' [protected]' : ''} (${b.commit.sha.slice(0, 7)})`).join('\n');
      }
      case 'create_branch': {
        if (!cfg.allowWorkflow) return 'Tạo nhánh đang bị tắt trong thiết lập AI.';
        const br = String(input.branch || '').trim(), from = String(input.from || cur()).trim();
        if (!br) return 'Thiếu tên nhánh mới.';
        if (!(await approve(`Tạo nhánh ${br}`, `Từ nhánh: ${from}`))) return 'Người dùng từ chối.';
        const base = await gh(`${repoPath}/git/ref/heads/${enc(from)}`);
        await gh(`${repoPath}/git/refs`, { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${br}`, sha: base.object.sha }) });
        if (input.switch_to !== false) { hooks.setBranch?.(br); hooks.onChange?.('', 'branch'); }
        log(`Đã tạo nhánh ${br}`);
        return `Đã tạo nhánh ${br} từ ${from}${input.switch_to !== false ? ' và chuyển sang làm việc trên nhánh này' : ''}.`;
      }
      case 'switch_branch': {
        const br = String(input.branch || '').trim();
        if (!br) return 'Thiếu tên nhánh.';
        await gh(`${repoPath}/branches/${enc(br)}`); // kiểm tra nhánh tồn tại
        hooks.setBranch?.(br);
        hooks.onChange?.('', 'branch');
        log(`Chuyển sang nhánh ${br}`);
        return `Đã chuyển sang nhánh ${br}.`;
      }
      case 'compare_branches': {
        const base = String(input.base || repo.default_branch).trim(), head = String(input.head || cur()).trim();
        log(`So sánh ${base}...${head}`);
        const d = await gh(`${repoPath}/compare/${enc(base)}...${enc(head)}`);
        const files = (d.files || []).slice(0, 40).map((f) => `  [${f.status}] ${f.filename} (+${f.additions}/-${f.deletions})`).join('\n');
        return `${base} → ${head}: ${d.status} (ahead ${d.ahead_by}, behind ${d.behind_by}, ${d.total_commits} commit)\n${files || 'Không có file khác biệt.'}`;
      }
      case 'get_repo_info': {
        log('Xem thông tin repo');
        const r = await gh(repoPath);
        return `Repo: ${r.full_name} (${r.private ? 'Private' : 'Public'})\nMô tả: ${r.description || '(trống)'}\nNhánh mặc định: ${r.default_branch} | Đang làm việc: ${cur()}\nNgôn ngữ: ${r.language || '—'} | Sao: ${r.stargazers_count} | Fork: ${r.forks_count} | Issue mở: ${r.open_issues_count}\nTự xoá nhánh sau merge: ${r.delete_branch_on_merge ? 'Bật' : 'Tắt'}\nCập nhật: ${r.updated_at}\nURL: ${r.html_url}`;
      }
      case 'update_repo_settings': {
        if (!cfg.allowWorkflow) return 'Sửa thiết lập repo đang bị tắt trong thiết lập AI.';
        const patch = {};
        for (const k of ['name', 'description', 'homepage', 'private', 'default_branch', 'delete_branch_on_merge']) if (input[k] !== undefined) patch[k] = input[k];
        if (!Object.keys(patch).length) return 'Không có trường nào để cập nhật.';
        if (!(await approve(patch.name ? `Đổi tên repo → ${patch.name}` : 'Cập nhật thiết lập repo', JSON.stringify(patch, null, 2)))) return 'Người dùng từ chối.';
        const updated = await gh(repoPath, { method: 'PATCH', body: JSON.stringify(patch) });
        if (updated?.full_name && updated.full_name !== repo.full_name) {
          Object.assign(repo, { name: updated.name, full_name: updated.full_name, html_url: updated.html_url, default_branch: updated.default_branch });
          repoPath = `/repos/${repo.full_name}`;
          if (repoEl) repoEl.textContent = repo.full_name;
          hooks.onRename?.(updated);
        } else if (updated?.default_branch) {
          repo.default_branch = updated.default_branch;
        }
        log(patch.name ? `Đã đổi tên repo → ${repo.full_name}` : 'Đã cập nhật thiết lập repo');
        return `Đã cập nhật thiết lập repo (${repo.full_name}): ${Object.keys(patch).join(', ')}.`;
      }
      case 'list_languages': {
        log('Xem ngôn ngữ');
        const langs = await gh(`${repoPath}/languages`);
        const tot = Object.values(langs).reduce((a, b) => a + b, 0) || 1;
        return Object.entries(langs).map(([k, v]) => `- ${k}: ${((v / tot) * 100).toFixed(1)}% (${v} byte)`).join('\n') || 'Chưa có thống kê ngôn ngữ.';
      }
      case 'list_contributors': {
        log('Xem contributors');
        const list = await gh(`${repoPath}/contributors?per_page=30`);
        return list.map((u) => `- ${u.login}: ${u.contributions} commit`).join('\n') || 'Chưa có dữ liệu.';
      }
      case 'list_tags': {
        log('Xem tags');
        const list = await gh(`${repoPath}/tags?per_page=${Math.min(input.limit || 30, 100)}`);
        return list.map((t) => `- ${t.name} (${t.commit.sha.slice(0, 7)})`).join('\n') || 'Chưa có tag nào.';
      }
      case 'list_releases': {
        log('Xem releases');
        const list = await gh(`${repoPath}/releases?per_page=${Math.min(input.limit || 15, 50)}`);
        return list.map((r) => `- ${r.tag_name}${r.name ? ' · ' + r.name : ''}${r.draft ? ' [draft]' : ''}${r.prerelease ? ' [pre]' : ''} (${r.published_at?.slice(0, 10) || ''}) ${r.html_url}`).join('\n') || 'Chưa có release nào.';
      }
      case 'create_release': {
        if (!cfg.allowWorkflow) return 'Tạo release đang bị tắt trong thiết lập AI.';
        const body = { tag_name: input.tag_name, name: input.name || input.tag_name, body: input.body || '', target_commitish: input.target_commitish || cur(), draft: !!input.draft, prerelease: !!input.prerelease };
        if (!(await approve(`Tạo Release ${body.tag_name}`, `${body.name} (nhánh ${body.target_commitish})\n\n${body.body}`))) return 'Người dùng từ chối.';
        const r = await gh(`${repoPath}/releases`, { method: 'POST', body: JSON.stringify(body) });
        log(`Đã tạo release ${r.tag_name}`);
        return `Đã tạo release ${r.tag_name}: ${r.html_url}`;
      }
      case 'list_issues': {
        log('Xem issues');
        const st = input.state || 'open', lim = Math.min(input.limit || 20, 50);
        const list = (await gh(`${repoPath}/issues?state=${encodeURIComponent(st)}&per_page=${lim}`)).filter((x) => !x.pull_request);
        return list.map((x) => `#${x.number} [${x.state}] ${x.title} (${x.user?.login || ''}) ${x.html_url}`).join('\n') || 'Không có issue nào.';
      }
      case 'create_issue': {
        if (!cfg.allowWorkflow) return 'Tạo issue đang bị tắt trong thiết lập AI.';
        if (!(await approve(`Tạo issue: ${input.title}`, input.body || ''))) return 'Người dùng từ chối.';
        const x = await gh(`${repoPath}/issues`, { method: 'POST', body: JSON.stringify({ title: input.title, body: input.body || '' }) });
        log(`Đã tạo issue #${x.number}`);
        return `Đã tạo issue #${x.number}: ${x.html_url}`;
      }
      case 'close_issue': {
        if (!cfg.allowWorkflow) return 'Đóng issue đang bị tắt trong thiết lập AI.';
        const num = Number(input.issue_number);
        if (!(await approve(`Đóng issue #${num}`, input.comment || ''))) return 'Người dùng từ chối.';
        if (input.comment) await gh(`${repoPath}/issues/${num}/comments`, { method: 'POST', body: JSON.stringify({ body: input.comment }) });
        await gh(`${repoPath}/issues/${num}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed' }) });
        log(`Đã đóng issue #${num}`);
        return `Đã đóng issue #${num}.`;
      }
      case 'list_workflows': {
        log('Xem workflows');
        const j = await gh(`${repoPath}/actions/workflows`);
        return (j.workflows || []).map((w) => `- ${w.name} (${w.path}) [${w.state}] id=${w.id}`).join('\n') || 'Không có workflow nào.';
      }
      case 'run_workflow': {
        if (!cfg.allowWorkflow) return 'Chạy workflow đang bị tắt trong thiết lập AI.';
        if (!(await approve(`Chạy workflow ${input.workflow}`, `Nhánh: ${cur()}`))) return 'Người dùng từ chối.';
        await gh(`${repoPath}/actions/workflows/${encodeURIComponent(input.workflow)}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: cur() }) });
        hooks.onChange?.('', 'run');
        return 'Đã kích hoạt workflow. Dùng latest_runs để xem kết quả.';
      }
      case 'rerun_workflow': {
        if (!cfg.allowWorkflow) return 'Chạy lại workflow đang bị tắt trong thiết lập AI.';
        if (!(await approve(`Chạy lại run #${input.run_id}`, ''))) return 'Người dùng từ chối.';
        await gh(`${repoPath}/actions/runs/${Number(input.run_id)}/rerun`, { method: 'POST' });
        hooks.onChange?.('', 'run');
        return `Đã kích hoạt chạy lại run #${input.run_id}.`;
      }
      case 'cancel_workflow': {
        if (!cfg.allowWorkflow) return 'Huỷ workflow đang bị tắt trong thiết lập AI.';
        if (!(await approve(`Huỷ run #${input.run_id}`, ''))) return 'Người dùng từ chối.';
        await gh(`${repoPath}/actions/runs/${Number(input.run_id)}/cancel`, { method: 'POST' });
        hooks.onChange?.('', 'run');
        return `Đã gửi yêu cầu huỷ run #${input.run_id}.`;
      }
      case 'open_pull_request': {
        if (!cfg.allowWorkflow) return 'Mở PR đang bị tắt trong thiết lập AI.';
        if (cur() === repo.default_branch) return 'Chưa có nhánh làm việc riêng (đang ở nhánh mặc định), không có gì để tạo PR.';
        if (!(await approve(`Mở Pull Request: ${input.title}`, `${cur()} → ${repo.default_branch}\n\n${input.body || ''}`))) return 'Người dùng từ chối.';
        const pr = await gh(`${repoPath}/pulls`, { method: 'POST', body: JSON.stringify({ title: input.title, body: input.body || '', head: cur(), base: repo.default_branch }) });
        addMsg('hn-ai', `Opened PR: <a target="_blank" rel="noopener" href="${esc(pr.html_url)}">#${pr.number} ${esc(pr.title)}</a>`);
        hooks.onChange?.('', 'pr', pr.html_url);
        return `Đã mở PR #${pr.number}: ${pr.html_url}`;
      }
      case 'list_pull_requests': {
        log('Xem Pull Requests');
        const st = input.state || 'open';
        const prs = await gh(`${repoPath}/pulls?state=${encodeURIComponent(st)}&per_page=20`);
        return prs.map((p) => `#${p.number} [${p.state}] ${p.title} (${p.head.ref} → ${p.base.ref}) ${p.html_url}`).join('\n') || 'Không có Pull Request nào.';
      }
      case 'get_pull_request': {
        const num = Number(input.pull_number);
        log(`Xem PR #${num}`);
        const [pr, files] = await Promise.all([gh(`${repoPath}/pulls/${num}`), gh(`${repoPath}/pulls/${num}/files?per_page=50`)]);
        const fs = files.slice(0, 25).map((f) => `== [${f.status}] ${f.filename} (+${f.additions}/-${f.deletions})\n${(f.patch || '').slice(0, 1000)}`).join('\n');
        return `PR #${pr.number} [${pr.state}${pr.merged ? '/merged' : ''}] ${pr.title}\n${pr.head.ref} → ${pr.base.ref} · mergeable: ${pr.mergeable ?? 'đang kiểm tra'}\n${pr.body || ''}\n\n${cap(fs, cfg.readLimit)}`;
      }
      case 'comment_pr_or_issue': {
        if (!cfg.allowWorkflow) return 'Bình luận PR/Issue đang bị tắt trong thiết lập AI.';
        const num = Number(input.number);
        if (!(await approve(`Bình luận #${num}`, input.body))) return 'Người dùng từ chối.';
        const c = await gh(`${repoPath}/issues/${num}/comments`, { method: 'POST', body: JSON.stringify({ body: input.body }) });
        log(`Đã bình luận #${num}`);
        return `Đã gửi bình luận vào #${num}: ${c.html_url}`;
      }
      case 'close_pull_request': {
        if (!cfg.allowWorkflow) return 'Đóng PR đang bị tắt trong thiết lập AI.';
        const num = Number(input.pull_number);
        if (!(await approve(`Đóng PR #${num}`, 'Đóng Pull Request mà không merge'))) return 'Người dùng từ chối.';
        await gh(`${repoPath}/pulls/${num}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed' }) });
        log(`Đã đóng PR #${num}`);
        return `Đã đóng PR #${num}.`;
      }
      case 'merge_pull_request': {
        if (!cfg.allowWorkflow) return 'Merge PR đang bị tắt trong thiết lập AI.';
        const num = Number(input.pull_number);
        const pr = await gh(`${repoPath}/pulls/${num}`);
        const method = input.merge_method || 'squash';
        const del = input.delete_branch !== false;
        if (!(await approve(`Merge PR #${num}: ${pr.title}`, `${pr.head.ref} → ${pr.base.ref} (${method})${del ? '\nSau khi merge sẽ xoá nhánh ' + pr.head.ref : ''}`))) return 'Người dùng từ chối.';
        const r = await gh(`${repoPath}/pulls/${num}/merge`, { method: 'PUT', body: JSON.stringify({ merge_method: method }) });
        let note = `Đã merge PR #${num} (${r.sha?.slice(0, 7) || ''}).`;
        if (del && pr.head.ref && pr.head.ref !== repo.default_branch) {
          try {
            await gh(`${repoPath}/git/refs/heads/${enc(pr.head.ref)}`, { method: 'DELETE' });
            note += ` Đã xoá nhánh ${pr.head.ref}.`;
          } catch (e) { note += ` (Không xoá được nhánh ${pr.head.ref}: ${e.message})`; }
        }
        if (cur() === pr.head.ref) hooks.setBranch?.(repo.default_branch);
        hooks.onChange?.('', 'pr', '');
        hooks.onChange?.('', 'merge');
        log(note);
        return note;
      }
      case 'delete_branch': {
        if (!cfg.allowWorkflow) return 'Xoá nhánh đang bị tắt trong thiết lập AI.';
        const br = String(input.branch || '').trim();
        if (!br || br === repo.default_branch) return `Không được xoá nhánh mặc định (${repo.default_branch}).`;
        if (!(await approve(`Xoá nhánh ${br}`, `DELETE refs/heads/${br}`))) return 'Người dùng từ chối.';
        await gh(`${repoPath}/git/refs/heads/${enc(br)}`, { method: 'DELETE' });
        if (cur() === br) hooks.setBranch?.(repo.default_branch);
        hooks.onChange?.('', 'branch');
        log(`Đã xoá nhánh ${br}`);
        return `Đã xoá nhánh ${br}.`;
      }
      case 'latest_runs': {
        log('Xem workflow runs');
        const j = await gh(`${repoPath}/actions/runs?per_page=${Math.min(input.limit || 5, 20)}`);
        return j.workflow_runs.map((w) => `#${w.id} ${w.name} [${w.conclusion || w.status}] ${w.head_sha.slice(0, 7)} ${w.html_url}`).join('\n') || 'Chưa có run.';
      }
      case 'run_logs': {
        log(`Đọc log run ${input.run_id}`);
        const jobs = (await gh(`${repoPath}/actions/runs/${input.run_id}/jobs`)).jobs;
        let out = '';
        for (const jb of jobs) {
          out += `== Job ${jb.name} [${jb.conclusion || jb.status}]\n`;
          out += jb.steps.map((st) => `  ${st.number}. ${st.name} [${st.conclusion || st.status}]`).join('\n') + '\n';
          if (jb.conclusion === 'failure') {
            try {
              const res = await fetch(`https://api.github.com${repoPath}/actions/jobs/${jb.id}/logs`, { headers: { Authorization: `Bearer ${gh.token()}`, Accept: 'application/vnd.github+json' } });
              out += '--- log (cuối) ---\n' + (await res.text()).slice(-6000) + '\n';
            } catch (e) { out += `(không tải được log: ${e.message})\n`; }
          }
        }
        return out;
      }
      default:
        return 'Công cụ không tồn tại.';
    }
  }

  // Lịch sử gửi đi: lược bớt kết quả công cụ / nội dung file cũ (giữ nguyên ~8 tin gần nhất) + đặt điểm cache ở tin cuối
  function prepared(cfg, forAnthropic = true) {
    const keep = 8, n = history.length;
    const msgs = history.map((m, i) => {
      if (!Array.isArray(m.content)) return m;
      const trim = cfg.trimOld && i < n - keep;
      return { role: m.role, content: m.content.map((b) => {
        let out = b;
        if (trim && b.type === 'tool_result' && typeof b.content === 'string' && b.content.length > 600) out = { ...out, content: `${b.content.slice(0, 600)}\n…(đã lược bớt ${b.content.length - 600} ký tự kết quả cũ)` };
        if (trim && b.type === 'tool_use' && b.input && typeof b.input.content === 'string' && b.input.content.length > 600) out = { ...out, input: { ...b.input, content: `${b.input.content.slice(0, 200)}\n…(đã lược bớt ${b.input.content.length - 200} ký tự)` } };
        if (forAnthropic) { const { _name, _sig, ...clean } = out; return clean; }
        return out;
      }) };
    });
    if (forAnthropic && cfg.cache && msgs.length) {
      const last = msgs[msgs.length - 1];
      const blocks = typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : last.content.map((b) => ({ ...b }));
      blocks[blocks.length - 1] = { ...blocks[blocks.length - 1], cache_control: { type: 'ephemeral' } };
      msgs[msgs.length - 1] = { role: last.role, content: blocks };
    }
    return msgs;
  }

  function parseRetryMs(res, errJson, attempt) {
    const hdr = Number(res.headers.get('retry-after')) || 0;
    if (hdr > 0) return Math.min(65000, Math.ceil(hdr * 1000) + 500);
    const details = errJson?.error?.details;
    if (Array.isArray(details)) {
      for (const d of details) {
        if (typeof d?.retryDelay === 'string') {
          const m = d.retryDelay.match(/([\d.]+)\s*s/i);
          if (m) return Math.min(65000, Math.ceil(Number(m[1]) * 1000) + 1000);
        }
      }
    }
    const msg = String(errJson?.error?.message || errJson?.message || '');
    const m = msg.match(/retry in\s+([\d.]+)\s*s/i);
    if (m) return Math.min(65000, Math.ceil(Number(m[1]) * 1000) + 1000);
    return Math.min(20000, 1500 * 2 ** attempt);
  }

  // Gọi Google AI Studio (Gemini API): streaming SSE, function calling, tự thử lại khi 429/5xx
  let gCallId = 0;
  async function callGemini(cfg, onText, prov) {
    const key = await askKey(false);
    if (!key) throw new Error(`Missing ${prov.name} API key.`);
    const msgs = prepared(cfg, false);
    const idToName = new Map();
    const contents = msgs.map((m) => {
      const role = m.role === 'assistant' ? 'model' : 'user';
      if (typeof m.content === 'string') return { role, parts: [{ text: m.content }] };
      const parts = [];
      for (const b of m.content) {
        if (b.type === 'text' && b.text) parts.push({ text: b.text });
        else if (b.type === 'tool_use') {
          idToName.set(b.id, b.name);
          const p = { functionCall: { name: b.name, args: b.input || {} } };
          if (b._sig) p.thoughtSignature = b._sig;
          parts.push(p);
        } else if (b.type === 'tool_result') {
          parts.push({ functionResponse: { name: b._name || idToName.get(b.tool_use_id) || 'tool', response: { result: b.content } } });
        }
      }
      return { role, parts: parts.length ? parts : [{ text: '' }] };
    });
    const body = {
      systemInstruction: { parts: [{ text: buildSystem(cfg) }] },
      contents,
      tools: [{ functionDeclarations: toolsFor(cfg).map((t) => (Object.keys(t.input_schema?.properties || {}).length ? { name: t.name, description: t.description, parameters: t.input_schema } : { name: t.name, description: t.description })) }],
      generationConfig: { maxOutputTokens: cfg.maxTokens },
    };
    const model = getModel();
    const base = String(prov.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
    const url = `${base}/models/${encodeURIComponent(model)}:${cfg.stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`;
    let res;
    for (let attempt = 0; ; attempt++) {
      res = await fetch(url, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(body),
      });
      if (res.ok) break;
      let errJson = null, msg = res.statusText;
      try { errJson = await res.json(); msg = errJson?.error?.message || msg; } catch { /* không phải JSON */ }
      if ([429, 500, 502, 503, 504].includes(res.status) && attempt < cfg.retries) {
        const wait = parseRetryMs(res, errJson, attempt);
        const note = addMsg('hn-tool', `API busy (${res.status}), retrying in ${Math.ceil(wait / 1000)}s (${attempt + 1}/${cfg.retries})...`);
        await sleep(wait, ctrl.signal); note.remove();
        continue;
      }
      throw new Error(`${res.status}: ${msg}`);
    }
    let fullText = '', finishReason = null;
    const toolBlocks = [], usage = {};
    const consume = (j) => {
      if (j.usageMetadata) {
        usage.input_tokens = j.usageMetadata.promptTokenCount || 0;
        usage.output_tokens = j.usageMetadata.candidatesTokenCount || 0;
        usage.cache_read_input_tokens = j.usageMetadata.cachedContentTokenCount || 0;
      }
      const cand = j.candidates?.[0];
      if (!cand) return;
      if (cand.finishReason) finishReason = cand.finishReason;
      for (const p of cand.content?.parts || []) {
        if (p.text && !p.thought) { fullText += p.text; if (cfg.stream) onText(0, fullText); }
        else if (p.functionCall) toolBlocks.push({ type: 'tool_use', id: `g_${++gCallId}`, name: p.functionCall.name, input: p.functionCall.args || {}, ...(p.thoughtSignature ? { _sig: p.thoughtSignature } : {}) });
      }
    };
    if (!cfg.stream) {
      consume(await res.json());
    } else {
      const reader = res.body.getReader(), dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true }).replace(/\r\n/g, '\n');
        let k;
        while ((k = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, k); buf = buf.slice(k + 2);
          for (const line of chunk.split('\n')) {
            if (!line.startsWith('data:')) continue;
            const raw = line.slice(5).trim();
            if (raw && raw !== '[DONE]') consume(JSON.parse(raw));
          }
        }
      }
    }
    const content = [...(fullText ? [{ type: 'text', text: fullText }] : []), ...toolBlocks];
    const stop_reason = toolBlocks.length ? 'tool_use' : finishReason === 'MAX_TOKENS' ? 'max_tokens' : 'end_turn';
    return { content, stop_reason, usage, streamed: cfg.stream };
  }

  // Gọi Claude: streaming SSE (hiện chữ dần), tự thử lại khi 429/5xx, hỗ trợ dừng giữa chừng
  async function callClaude(cfg, onText, prov) {
    const key = await askKey(false);
    if (!key) throw new Error(`Missing ${prov.name} API key.`);
    const body = {
      model: getModel(), max_tokens: cfg.maxTokens, stream: cfg.stream, tools: toolsFor(cfg), messages: prepared(cfg, true),
      system: [{ type: 'text', text: buildSystem(cfg), ...(cfg.cache ? { cache_control: { type: 'ephemeral' } } : {}) }],
    };
    const base = String(prov.baseUrl || 'https://api.anthropic.com/v1').replace(/\/+$/, '');
    const url = /\/messages$/i.test(base) ? base : `${base}/messages`;
    let res;
    for (let attempt = 0; ; attempt++) {
      res = await fetch(url, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
        body: JSON.stringify(body),
      });
      if (res.ok) break;
      if ([429, 500, 502, 503, 529].includes(res.status) && attempt < cfg.retries) {
        const wait = (Number(res.headers.get('retry-after')) || 0) * 1000 || Math.min(20000, 1500 * 2 ** attempt);
        const note = addMsg('hn-tool', `API busy (${res.status}), retrying in ${Math.round(wait / 1000)}s (${attempt + 1}/${cfg.retries})`);
        await sleep(wait, ctrl.signal); note.remove();
        continue;
      }
      let msg = res.statusText;
      try { msg = (await res.json()).error?.message || msg; } catch { /* không phải JSON */ }
      throw new Error(`${res.status}: ${msg}`);
    }
    if (!cfg.stream) return { ...(await res.json()), streamed: false };

    const blocks = [], usage = {}; let stop = null;
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = '';
    const onEvent = (e) => {
      if (e.type === 'message_start') Object.assign(usage, e.message.usage || {});
      else if (e.type === 'content_block_start') blocks[e.index] = { ...e.content_block, _json: '' };
      else if (e.type === 'content_block_delta') {
        const b = blocks[e.index];
        if (e.delta.type === 'text_delta') { b.text += e.delta.text; onText(e.index, b.text); }
        else if (e.delta.type === 'input_json_delta') b._json += e.delta.partial_json;
      } else if (e.type === 'content_block_stop') {
        const b = blocks[e.index];
        if (b?.type === 'tool_use') { try { b.input = b._json ? JSON.parse(b._json) : {}; } catch { b.input = {}; b._badJson = true; } }
      } else if (e.type === 'message_delta') { stop = e.delta.stop_reason; Object.assign(usage, e.usage || {}); }
      else if (e.type === 'error') throw new Error(e.error?.message || 'Lỗi streaming');
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let k;
      while ((k = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, k); buf = buf.slice(k + 2);
        const line = chunk.split('\n').find((l) => l.startsWith('data:'));
        if (line) onEvent(JSON.parse(line.slice(5)));
      }
    }
    const content = blocks.filter(Boolean).map(({ _json, _badJson, ...b }) => b);
    return { content, stop_reason: stop, usage, streamed: true };
  }

  // Gọi AI tuỳ chỉnh theo chuẩn OpenAI-compatible (/chat/completions): hỗ trợ streaming SSE + function calling
  async function callOpenAICompat(cfg, onText, prov) {
    const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\b/i.test(prov.baseUrl || '');
    let key = getAiKey(prov.id);
    if (!key && !isLocal) key = await askKey(false);
    if (!key && !isLocal) throw new Error(`Missing ${prov.name} API key.`);

    const msgs = prepared(cfg, false);
    const oaiMsgs = [{ role: 'system', content: buildSystem(cfg) }];
    for (const m of msgs) {
      if (typeof m.content === 'string') {
        oaiMsgs.push({ role: m.role, content: m.content });
        continue;
      }
      if (m.role === 'assistant') {
        const text = m.content.filter((b) => b.type === 'text' && b.text).map((b) => b.text).join('');
        const tcs = m.content.filter((b) => b.type === 'tool_use').map((b) => ({
          id: b.id,
          type: 'function',
          function: { name: b.name, arguments: JSON.stringify(b.input || {}) },
        }));
        const msg = { role: 'assistant', content: text || (tcs.length ? null : '') };
        if (tcs.length) msg.tool_calls = tcs;
        oaiMsgs.push(msg);
      } else {
        const textParts = m.content.filter((b) => b.type === 'text' && b.text).map((b) => b.text).join('\n');
        const toolResults = m.content.filter((b) => b.type === 'tool_result');
        for (const tr of toolResults) {
          oaiMsgs.push({ role: 'tool', tool_call_id: tr.tool_use_id, content: String(tr.content ?? '') });
        }
        if (textParts) oaiMsgs.push({ role: 'user', content: textParts });
      }
    }

    const body = {
      model: getModel(),
      messages: oaiMsgs,
      max_tokens: cfg.maxTokens,
      stream: cfg.stream,
      tools: toolsFor(cfg).map((t) => ({
        type: 'function',
        function: { name: t.name, description: t.description, parameters: t.input_schema },
      })),
    };
    const base = String(prov.baseUrl || '').replace(/\/+$/, '');
    const url = /\/chat\/completions$/i.test(base) ? base : `${base}/chat/completions`;
    const headers = { 'content-type': 'application/json' };
    if (key) headers.Authorization = `Bearer ${key}`;

    let res;
    for (let attempt = 0; ; attempt++) {
      res = await fetch(url, { method: 'POST', signal: ctrl.signal, headers, body: JSON.stringify(body) });
      if (res.ok) break;
      if ([429, 500, 502, 503, 504].includes(res.status) && attempt < cfg.retries) {
        const wait = (Number(res.headers.get('retry-after')) || 0) * 1000 || Math.min(20000, 1500 * 2 ** attempt);
        const note = addMsg('hn-tool', `API busy (${res.status}), retrying in ${Math.round(wait / 1000)}s (${attempt + 1}/${cfg.retries})`);
        await sleep(wait, ctrl.signal); note.remove();
        continue;
      }
      let msg = res.statusText;
      try { const ej = await res.json(); msg = ej.error?.message || ej.message || msg; } catch { /* không phải JSON */ }
      throw new Error(`${res.status}: ${msg}`);
    }

    let fullText = '', finishReason = null;
    const tcMap = new Map();
    const usage = {};
    const parseArgs = (raw) => { try { return raw ? JSON.parse(raw) : {}; } catch { return {}; } };

    if (!cfg.stream) {
      const j = await res.json();
      if (j.usage) { usage.input_tokens = j.usage.prompt_tokens || 0; usage.output_tokens = j.usage.completion_tokens || 0; }
      const ch = j.choices?.[0];
      finishReason = ch?.finish_reason || null;
      fullText = ch?.message?.content || '';
      (ch?.message?.tool_calls || []).forEach((tc, idx) => {
        tcMap.set(idx, { id: tc.id || `oai_${idx + 1}`, name: tc.function?.name || '', args: tc.function?.arguments || '' });
      });
    } else {
      const reader = res.body.getReader(), dec = new TextDecoder();
      let buf = '';
      const consume = (j) => {
        if (j.usage) { usage.input_tokens = j.usage.prompt_tokens || 0; usage.output_tokens = j.usage.completion_tokens || 0; }
        const ch = j.choices?.[0];
        if (!ch) return;
        if (ch.finish_reason) finishReason = ch.finish_reason;
        const d = ch.delta || {};
        if (typeof d.content === 'string' && d.content) {
          fullText += d.content;
          onText(0, fullText);
        }
        if (Array.isArray(d.tool_calls)) {
          for (const tc of d.tool_calls) {
            const idx = tc.index ?? 0;
            const cur = tcMap.get(idx) || { id: tc.id || `oai_${idx + 1}`, name: '', args: '' };
            if (tc.id) cur.id = tc.id;
            if (tc.function?.name) cur.name += tc.function.name;
            if (tc.function?.arguments) cur.args += tc.function.arguments;
            tcMap.set(idx, cur);
          }
        }
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true }).replace(/\r\n/g, '\n');
        let k;
        while ((k = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, k); buf = buf.slice(k + 2);
          for (const line of chunk.split('\n')) {
            if (!line.startsWith('data:')) continue;
            const raw = line.slice(5).trim();
            if (raw && raw !== '[DONE]') {
              try { consume(JSON.parse(raw)); } catch { /* bỏ qua chunk lỗi */ }
            }
          }
        }
      }
    }

    const toolBlocks = [...tcMap.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, tc]) => ({ type: 'tool_use', id: tc.id, name: tc.name, input: parseArgs(tc.args) }))
      .filter((b) => b.name);
    const content = [...(fullText ? [{ type: 'text', text: fullText }] : []), ...toolBlocks];
    const stop_reason = toolBlocks.length ? 'tool_use' : finishReason === 'length' ? 'max_tokens' : 'end_turn';
    return { content, stop_reason, usage, streamed: cfg.stream };
  }

  async function turn(userText) {
    lastTaskText = userText;
    const cfg = getCfg();
    const ctx = hooks.getContext?.();
    history.push({ role: 'user', content: ctx ? `[Ngữ cảnh: ${ctx}]\n${userText}` : userText });
    addMsg('hn-user', fmt(userText));
    const tot = { in: 0, out: 0, cr: 0, cw: 0 };
    let finished = false;
    for (let i = 0; i < cfg.maxSteps; i++) {
      if (ctrl.signal.aborted) throw new DOMException('Stopped', 'AbortError');
      let thinking = addMsg('hn-tool', `Processing (step ${i + 1}/${cfg.maxSteps})`);
      const els = new Map(); let raf = 0;
      let j;
      try {
        const prov = getProviderInfo();
        if (!prov) throw new Error('No AI provider configured. Open HINO Menu → AI to add one.');
        const callAI = prov.apiFormat === 'anthropic'
          ? (c, cb) => callClaude(c, cb, prov)
          : prov.apiFormat === 'gemini'
            ? (c, cb) => callGemini(c, cb, prov)
            : (c, cb) => callOpenAICompat(c, cb, prov);
        j = await callAI(cfg, (idx, text) => { // chữ về tới đâu hiện tới đó
          thinking?.remove(); thinking = null;
          let el = els.get(idx);
          if (!el) { el = addMsg('hn-ai', ''); els.set(idx, el); }
          cancelAnimationFrame(raf);
          raf = requestAnimationFrame(() => { el.innerHTML = fmt(text); msgsEl.scrollTop = msgsEl.scrollHeight; });
        });
      } finally { thinking?.remove(); cancelAnimationFrame(raf); }
      const u = j.usage || {};
      tot.in += u.input_tokens || 0; tot.out += u.output_tokens || 0; tot.cr += u.cache_read_input_tokens || 0; tot.cw += u.cache_creation_input_tokens || 0;
      history.push({ role: 'assistant', content: j.content });
      j.content.forEach((b, idx) => {
        if (b.type !== 'text' || !b.text.trim()) return;
        if (j.streamed) { const el = els.get(idx); if (el) el.innerHTML = fmt(b.text); } else addMsg('hn-ai', fmt(b.text));
        speak(b.text);
      });
      if (j.stop_reason === 'max_tokens') addMsg('hn-tool', 'Response was cut off due to max_tokens (increase in AI settings if needed).');
      if (j.stop_reason !== 'tool_use') { finished = true; break; }
      const results = [];
      for (const b of j.content.filter((x) => x.type === 'tool_use')) {
        if (ctrl.signal.aborted) throw new DOMException('Stopped', 'AbortError');
        try {
          results.push({ type: 'tool_result', tool_use_id: b.id, _name: b.name, content: cap(String(await runTool(b.name, b.input)), cfg.readLimit * 2) });
        } catch (e) {
          results.push({ type: 'tool_result', tool_use_id: b.id, _name: b.name, content: `Error: ${e.message}`, is_error: true });
        }
      }
      history.push({ role: 'user', content: results });
    }
    if (!finished) addMsg('hn-tool', `Reached max ${cfg.maxSteps} API steps. Say "continue" to resume (or increase the limit in AI settings).`);
    addMsg('hn-tool', `Tokens: in ${tot.in} · out ${tot.out}${tot.cr || tot.cw ? ` · cache read ${tot.cr} / write ${tot.cw}` : ''}`);
  }

  async function send() {
    const t = textEl.value.trim();
    if (!t || busy) return;
    textEl.value = '';
    busy = true; ctrl = new AbortController();
    sendBtn.innerHTML = ICO_STOP; sendBtn.title = 'Stop'; sendBtn.classList.add('danger'); sendBtn.classList.remove('primary');
    const mark = history.length;
    try {
      await turn(t);
    } catch (e) {
      if (e.name === 'AbortError') addMsg('hn-tool', 'Stopped.');
      else addMsg('hn-err', esc(e.message));
      history.length = mark; // bỏ lượt lỗi/bị dừng để lịch sử không bị lệch tool_use/tool_result
    }
    busy = false; ctrl = null;
    sendBtn.innerHTML = ICO_SEND; sendBtn.title = 'Send'; sendBtn.classList.remove('danger'); sendBtn.classList.add('primary');
    if (document.activeElement === textEl) textEl.focus(); // chỉ giữ con trỏ nếu bạn vẫn đang ở ô chat; không giành focus khỏi chỗ khác
  }
  root.querySelector('#hn-form').onsubmit = (e) => { e.preventDefault(); if (busy) ctrl?.abort(); else send(); }; // đang chạy: nút Gửi thành Dừng
  textEl.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!busy) send(); } };
  return {
    onBranchChange: (name, fromAgent = false) => {
      stayOnDefault = false;
      syncBrLabel();
      if (!fromAgent && history.length) {
        addMsg('hn-tool', `Switched working branch to ${esc(name)}`);
        history.push({ role: 'user', content: `[System: User switched the current working branch to "${name}". All actions and replies from now on apply to branch "${name}".]` });
        history.push({ role: 'assistant', content: [{ type: 'text', text: `Synced to branch ${name}.` }] });
      }
    },
  };
}
