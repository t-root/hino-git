// Điều khiển bằng cử chỉ tay qua camera, chạy hoàn toàn trong trình duyệt.
// Camera chỉ dùng để tracking (video ẩn, không hiển thị); cử chỉ được dịch thành thao tác trên trang.
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { createAiConfig } from '../aiconfig.js';
import { uiAlert } from '../modal.js';
import { GestureEngine } from './engine.js';
import { TextInputSession } from './text.js';

const BASE = import.meta.env.BASE_URL;
const TEXT_INPUT = 'input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=range]), textarea';

const sysLang = () => ((navigator.languages?.[0] || navigator.language || 'en').toLowerCase().startsWith('vi') ? 'vi' : 'en');
const HC_KEY = 'hino-git-hand'; // 1 = đang bật điều khiển tay (lưu để lần sau tự bật lại)
let manualPause = false, autoPause = false; // tạm dừng: F8 (thủ công) hoặc tự động khi tab bị ẩn
let captured = null, wasTyping = false, running = false, starting = false, paused = false, stream = null, video, landmarker, engine, session, sent = '';
let hover = null, dragging = false, cursor, chip, statusEl, lastAction = '-', fps = 0, frames = 0, ft = 0;

const $ = (tag, props = {}, parent = document.body) => Object.assign(parent.appendChild(document.createElement(tag)), props);

function mouseEvt(type, el, x, y, extra = {}) {
  el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, ...extra }));
}
function pointerEvt(type, el, x, y, extra = {}) {
  el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, pointerType: 'mouse', isPrimary: true, ...extra }));
}
const clickable = (el) => el?.closest('button, a, input, select, textarea, label, summary, [role=button], [role=option], .fn, .ws-br-opt, .dr-opt, .repo-card, .lk-node, [data-x]');

function clearHover(x = 0, y = 0) {
  for (let n = hover; n && n !== document; n = n.parentElement) {
    n.classList?.remove('hc-hover');
    if (!n.isConnected) continue;
    pointerEvt('pointerleave', n, x, y, { bubbles: false });
    mouseEvt('mouseleave', n, x, y, { bubbles: false });
  }
  hover = null;
}

function moveTo(nx, ny) {
  const x = nx * innerWidth, y = ny * innerHeight;
  cursor.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  const el = document.elementFromPoint(x, y);
  if (el !== hover) {
    const prev = hover;
    for (let n = prev; n && n !== document; n = n.parentElement) {
      if (!el || !n.contains(el)) {
        n.classList?.remove('hc-hover');
        if (!n.isConnected) continue;
        pointerEvt('pointerleave', n, x, y, { bubbles: false });
        mouseEvt('mouseleave', n, x, y, { bubbles: false });
      }
    }
    const entering = [];
    for (let n = el; n && n !== document; n = n.parentElement) {
      if (!prev || !n.contains(prev)) entering.push(n);
    }
    for (let i = entering.length - 1; i >= 0; i--) {
      const n = entering[i];
      n.classList?.add('hc-hover');
      pointerEvt('pointerenter', n, x, y, { bubbles: false });
      mouseEvt('mouseenter', n, x, y, { bubbles: false });
    }
    hover = el;
    cursor.classList.toggle('over', !!clickable(el));
  }
  const t = captured?.isConnected ? captured : el; // đang nhấn giữ: sự kiện giả không có pointer capture nên tự gửi move/up tới phần tử đã nhận pointerdown (như chuột thật)
  const buttons = dragging ? 1 : 0;
  if (t) { pointerEvt('pointermove', t, x, y, { buttons }); mouseEvt('mousemove', t, x, y, { buttons }); }
  return { x, y, el };
}

function isScrollable(n) {
  if (!n) return false;
  const s = getComputedStyle(n);
  return (/(auto|scroll)/.test(s.overflowY) && n.scrollHeight > n.clientHeight + 1)
    || (/(auto|scroll)/.test(s.overflowX) && n.scrollWidth > n.clientWidth + 1);
}
function scrollParent(el) {
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    if (isScrollable(n)) return n;
  }
  // con trỏ nằm trên khung file (.holo) nhưng không trúng trực tiếp textarea (vd. thanh số dòng, thanh tiêu đề): vẫn cuộn nội dung file bên trong khung đó
  const panel = el?.closest?.('.holo');
  if (panel) {
    for (const sel of ['.hn-modal-scroll', '.codewrap textarea', '.files', '.hn-msgs', '.imgview', '.dr-list']) {
      const inner = panel.querySelector(sel);
      if (isScrollable(inner)) return inner;
    }
  }
  return document.scrollingElement;
}

function handle(e) {
  const { x, y, el } = e.kind === 'scroll' ? { x: 0, y: 0, el: hover } : moveTo(e.x, e.y);
  switch (e.kind) {
    case 'click': {
      const prevFocus = document.activeElement;
      cursor.classList.add('press', 'flash'); setTimeout(() => cursor.classList.remove('press', 'flash'), 240);
      if (el) {
        const t = clickable(el) || el;
        t.focus?.();
        if (t.tagName === 'SELECT' && t.showPicker) { try { t.showPicker(); } catch { /* bỏ qua */ } }
        else if (t.tagName === 'CANVAS') { pointerEvt('pointerdown', t, x, y, { button: 0, buttons: 1 }); pointerEvt('pointerup', t, x, y, { button: 0, buttons: 0 }); mouseEvt('click', t, x, y); } // canvas cần toạ độ thật để raycast, phải nhả pointerup để không kẹt kéo
        else t.click();
      }
      if (document.activeElement !== prevFocus) newContext(); // chỉ bắt đầu văn bản mới khi chọn ô nhập khác; click không đổi ô thì giữ nguyên bit đang nhập
      break;
    }
    case 'down':
      dragging = true; cursor.classList.add('press');
      if (el) { pointerEvt('pointerdown', el, x, y, { button: 0, buttons: 1 }); mouseEvt('mousedown', el, x, y, { button: 0, buttons: 1 }); captured = el; }
      break;
    case 'up':
      dragging = false; cursor.classList.remove('press');
      { const t = captured?.isConnected ? captured : (el || window); captured = null; pointerEvt('pointerup', t, x, y, { button: 0, buttons: 0 }); mouseEvt('mouseup', t, x, y, { button: 0, buttons: 0 }); }
      break;
    case 'right_click':
      cursor.classList.add('press', 'flash'); setTimeout(() => cursor.classList.remove('press', 'flash'), 240);
      if (el) { // chuột phải thật tại con trỏ (như hand_control): down → up → contextmenu
        pointerEvt('pointerdown', el, x, y, { button: 2, buttons: 2 }); mouseEvt('mousedown', el, x, y, { button: 2, buttons: 2 });
        pointerEvt('pointerup', el, x, y, { button: 2, buttons: 0 }); mouseEvt('mouseup', el, x, y, { button: 2, buttons: 0 });
        mouseEvt('contextmenu', el, x, y, { button: 2 });
      }
      break;
    case 'scroll': {
      const target = hover?.isConnected ? hover : document.elementFromPoint(engine.lastPos[0] * innerWidth, engine.lastPos[1] * innerHeight);
      const t = scrollParent(target);
      if (t) { t.scrollLeft += e.x * 80; t.scrollTop += -e.y * 80; }
      break;
    }
    case 'zoom': {
      window.dispatchEvent(new CustomEvent('hc-zoom', { detail: e.value })); // phóng to = camera lại gần
      break;
    }
    default:
  }
  if (e.kind !== 'move') lastAction = e.kind;
}

// ----- gõ chữ vào ô đang focus (chỉ gửi phần chênh lệch) -----
function newContext() { session.newContext(); sent = ''; }

function syncText() {
  const el = document.activeElement;
  const target = session.buffer.text;
  if (!el?.matches?.(TEXT_INPUT) || target === sent) return;
  let n = 0;
  while (n < sent.length && n < target.length && sent[n] === target[n]) n++;
  const back = sent.length - n;
  for (let i = 0; i < back; i++) {
    const s = el.selectionStart;
    if (s > 0 && s === el.selectionEnd) el.setRangeText('', s - 1, s, 'end');
  }
  if (target.length > n) el.setRangeText(target.slice(n), el.selectionStart, el.selectionEnd, 'end');
  el.dispatchEvent(new InputEvent('input', { bubbles: true }));
  sent = target;
}

// bảng mã 6-bit luôn hiện khi bật điều khiển tay: 6 ô bit (đã nhập 1/0, ô trống là _), ngôn ngữ, ký tự vừa giải mã, chữ đang soạn
let bitsEl = null, bitsKey = '';
function renderBits() {
  if (!bitsEl) return;
  const need = !!document.activeElement?.matches?.(TEXT_INPUT); // chỉ hiện khi đang có ô nhập chữ được focus
  if (bitsEl.hidden === need) bitsEl.hidden = !need;
  if (!need) return;
  const bits = session.bitsText, key = `${bits}|${session.last}|${session.buffer.lang}|${paused}`;
  if (key === bitsKey) return;
  bitsKey = key;
  const cells = [...bits].map((b) => `<i class="${b === '1' ? 'b1' : b === '0' ? 'b0' : ''}">${b === '_' ? '' : b}</i>`).join('');
  bitsEl.className = `hc-bits${paused ? ' off' : ''}`;
  bitsEl.innerHTML = `<b class="lg">${session.buffer.lang.toUpperCase()}</b>${cells}<b class="ls">${esc(session.last)}</b>`;
}
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function renderStatus() {
  statusEl.textContent = `${paused ? 'PAUSED' : 'ON'} · ${fps.toFixed(0)}fps · ${session.buffer.lang.toUpperCase()} · ${session.bitsText} · ${session.last} · ${lastAction}`;
}

// ----- mỗi bàn tay nhận diện được có một con trỏ riêng (kiểu hino-xr); tay đang điều khiển dùng con trỏ đã lọc mượt -----
const makeCursor = () => $('div', { className: 'hc-cur', innerHTML: '<div class="hc-frame"><i class="tl"></i><i class="tr"></i><i class="bl"></i><i class="br"></i></div><div class="hc-pip"></div><div class="hc-ring hc-grip"></div><div class="hc-ring hc-fl"></div>' }); // con trỏ kiểu hino-xr: khung vuông 4 góc + chấm giữa (to dần khi giữ chụm) + vòng khi kéo + vòng nháy khi bấm
let extras = [];
const smoothPos = new Map(); // id -> [x, y] làm mượt nhẹ con trỏ tay phụ
function syncCursors(hands) {
  const zoom = engine.state === 'zoom';
  const pi = hands.findIndex((h) => h.id === engine.primaryId);
  if (!hands.length && hover) clearHover();
  cursor.style.display = hands.length && !zoom ? '' : 'none';
  cursor.style.setProperty('--p', engine.state === 'pending' ? Math.min(1, (performance.now() / 1000 - engine.t0) / engine.cfg.holdTime).toFixed(2) : engine.state === 'drag' ? 1 : 0);
  cursor.classList.toggle('drag', engine.state === 'drag');
  cursor.classList.toggle('scroll', engine.state === 'vscroll');
  cursor.classList.toggle('press', engine.state === 'pending' || engine.state === 'drag');
  const activeIds = new Set(hands.map((h) => h.id));
  for (const id of smoothPos.keys()) if (!activeIds.has(id)) smoothPos.delete(id);
  const others = zoom ? hands : hands.filter((_, i) => i !== pi);
  while (extras.length < others.length) extras.push(makeCursor());
  extras.forEach((c, i) => {
    const h = others[i];
    if (!h) { c.style.display = 'none'; return; }
    const q = engine.state === 'zoom' && h.pp ? h.pp : h.point;
    const prev = smoothPos.get(h.id);
    const sx = prev ? prev[0] + (q[0] - prev[0]) * 0.45 : q[0];
    const sy = prev ? prev[1] + (q[1] - prev[1]) * 0.45 : q[1];
    smoothPos.set(h.id, [sx, sy]);
    const x = sx * innerWidth, y = sy * innerHeight;
    c.style.display = '';
    c.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    c.classList.toggle('over', !!clickable(document.elementFromPoint(x, y)));
    c.classList.toggle('press', !!h.pinchIdx);
  });
}

// ----- vòng lặp tracking (tách khỏi requestAnimationFrame để không gây Violation với vòng render Three.js) -----
let lastVideoTime = -1, lastTs = 0, loopTimer = 0;
function loop() {
  if (!running) return;
  const tickStart = performance.now();
  if (video && landmarker && video.readyState >= 2 && video.videoWidth > 0 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    try {
      const now = performance.now();
      const ts = Math.max(lastTs + 1, Math.round(now));
      lastTs = ts;
      const res = landmarker.detectForVideo(video, ts);
      const hands = res.landmarks.map((lm) => lm.map((p) => [p.x, p.y, p.z]));
      const t = now / 1000;
      const events = engine.update(hands, t);
      if (!paused) {
        const typing = !!document.activeElement?.matches?.(TEXT_INPUT); // chỉ khi có ô nhập chữ đang focus (bàn phím bật) thì ngón giữa/áp út/út mới có tác dụng
        if (!typing && wasTyping) session.recognizer.reset();
        wasTyping = typing;
        const primaryHand = engine.prev.find((h) => h.id === engine.primaryId);
        const typingHands = primaryHand ? [primaryHand.lm] : hands;
        const acts = typing ? session.update(typingHands, t) : [];
        if (acts.length) lastAction = session.last;
        syncText();
        events.forEach(handle);
      } else if (dragging) handle({ kind: 'up', x: engine.lastPos[0], y: engine.lastPos[1] });
      renderBits();
      syncCursors(engine.prev);
      frames++;
      if (now - ft >= 1000) { fps = (frames * 1000) / (now - ft); frames = 0; ft = now; renderStatus(); }
    } catch (err) {
      console.warn('[hand-control]', err);
    }
  }
  const elapsed = performance.now() - tickStart;
  loopTimer = setTimeout(loop, Math.max(4, 33 - elapsed));
}

async function start(auto = false) {
  if (starting || running) return;
  starting = true;
  setBtn('Starting...');
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' }, audio: false });
    video = $('video', { muted: true, playsInline: true, autoplay: true, srcObject: stream });
    // Giữ zIndex dương và opacity 0.01 để Chrome không bóp FPS giải mã video do occlusion culling
    Object.assign(video.style, { position: 'fixed', right: '0', bottom: '0', width: '4px', height: '4px', opacity: '0.01', pointerEvents: 'none', zIndex: '1' });
    await video.play();
    const fileset = await FilesetResolver.forVisionTasks(`${BASE}wasm`);
    const opts = (delegate) => ({
      baseOptions: { modelAssetPath: `${BASE}models/hand_landmarker.task`, delegate },
      runningMode: 'VIDEO', numHands: 2,
      minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    });
    try { landmarker = await HandLandmarker.createFromOptions(fileset, opts('GPU')); } catch { landmarker = await HandLandmarker.createFromOptions(fileset, opts('CPU')); }
    engine = new GestureEngine();
    session = new TextInputSession();
    session.buffer.setLang(sysLang()); // ngôn ngữ nhập theo hệ thống (bộ gõ/ngôn ngữ trình duyệt), không chọn ở đây
    cursor = makeCursor();
    cursor.id = 'hc-cursor';
    cursor.style.display = 'none';
    statusEl = $('span', { className: 'hc-status' }, chip);
    bitsEl = $('div', { className: 'hc-bits' }); bitsKey = '';
    lastVideoTime = -1; lastTs = 0; frames = 0; fps = 0;
    manualPause = false; autoPause = document.hidden; paused = autoPause; running = true; ft = performance.now();
    chip.classList.add('on');
    setBtn('Disable Hand Control');
    localStorage.setItem(HC_KEY, '1');
    renderStatus();
    loop();
  } catch (err) {
    stop();
    setBtn('Hand Control');
    if (!auto) { localStorage.removeItem(HC_KEY); uiAlert('Hand Control', `Failed to start camera/tracking: ${err.message}`); }
  } finally {
    starting = false;
  }
}

function stop() {
  if (loopTimer) { clearTimeout(loopTimer); loopTimer = 0; }
  lastVideoTime = -1; lastTs = 0;
  if (dragging) {
    dragging = false;
    const t = captured?.isConnected ? captured : window;
    captured = null;
    pointerEvt('pointerup', t, 0, 0, { button: 0, buttons: 0 });
    mouseEvt('mouseup', t, 0, 0, { button: 0, buttons: 0 });
  }
  clearHover();
  running = false;
  stream?.getTracks().forEach((t) => t.stop());
  landmarker?.close();
  video?.remove(); cursor?.remove(); extras.forEach((c) => c.remove()); extras = []; statusEl?.remove(); bitsEl?.remove(); bitsEl = null;
  stream = landmarker = video = cursor = statusEl = null;
  chip?.classList.remove('on');
  setBtn('Hand Control');
}

let btn;
const setBtn = (t) => { if (btn) { btn.textContent = t; btn.title = t; } };

let uni = null, chipPanel = null;
// container = phần tử để nhét nút vào (thanh HUD); null = trả về panel 3D ghim ở đáy màn hình
export function placeChip(container, show = true) {
  if (!chip || !uni) return;
  if (chipPanel) { uni.removePanel(chipPanel); chipPanel = null; } // gỡ khỏi CSS3D trước khi chuyển chỗ
  if (container) { chip.removeAttribute('style'); /* xoá transform/position do CSS3D để lại */ chip.classList.add('in-bar'); container.insertBefore(chip, container.querySelector('#reload')); }
  else { chip.classList.remove('in-bar'); chipPanel = uni.addPanel(chip, { dist: 60, billboard: true, bottom: 14 }); chipPanel.visible = show; }
}

export function initHandControl(universe) {
  chip = document.createElement('div');
  chip.id = 'hc-chip';
  chip.className = 'holo hud';
  uni = universe;
  placeChip(null, false); // mặc định ẩn; chỉ hiện trong menu HINO ở trang chủ
  btn = $('button', { onclick: () => { if (running) { localStorage.removeItem(HC_KEY); stop(); } else start(); } }, chip);
  setBtn('Hand Control');
  chip.appendChild(createAiConfig()); // cấu hình AI dùng chung, nằm cạnh nút điều khiển tay
  if (localStorage.getItem(HC_KEY) === '1') start(true); // lần trước đang bật thì tự bật lại
  const syncPause = () => { paused = manualPause || autoPause; if (running) renderStatus(); };
  document.addEventListener('visibilitychange', () => { autoPause = document.hidden; syncPause(); }); // tab ẩn/hiện: tự dừng/tiếp, không cần nút
  addEventListener('keydown', (e) => { if (e.key === 'F8' && running) { e.preventDefault(); manualPause = !manualPause; syncPause(); } });
  addEventListener('languagechange', () => { if (session) session.buffer.setLang(sysLang()); });
}
