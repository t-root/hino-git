// Nội dung dài hơn khung (cây file, code) tự cuộn chậm xuống như đang đọc; chạm/rê vào hoặc cuộn tay thì dừng, rời ra một lúc mới cuộn tiếp.
const SEL = '.codewrap textarea'; // danh sách file không tự cuộn
const SPEED = 22, RESUME_MS = 3500, END_WAIT_MS = 1800;
const st = new WeakMap();
const get = (el) => { let s = st.get(el); if (!s) { s = { hold: 0, wait: 0, y: el.scrollTop }; st.set(el, s); } return s; };
const hold = (el, ms = Infinity) => { const s = get(el); s.hold = ms === Infinity ? Infinity : performance.now() + ms; };

export function initAutoScroll() {
  const target = (e) => e.target?.closest?.(SEL);
  addEventListener('pointerover', (e) => { const el = target(e); if (el) hold(el); });
  addEventListener('pointerout', (e) => { const el = target(e); if (el && !el.contains(e.relatedTarget)) hold(el, RESUME_MS); });
  addEventListener('pointerdown', (e) => { const el = target(e); if (el) hold(el); }, true);
  addEventListener('wheel', (e) => { const el = target(e); if (el) hold(el); }, { passive: true, capture: true });
  addEventListener('touchstart', (e) => { const el = target(e); if (el) hold(el); }, { passive: true, capture: true });
  let last = performance.now();
  const tick = (now) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    document.querySelectorAll(SEL).forEach((el) => {
      if (el.scrollHeight - el.clientHeight < 4 || el === document.activeElement) return;
      const s = get(el);
      if (now < s.hold || s.hold === Infinity) return;
      if (now < s.wait) return;
      if (Math.abs(el.scrollTop - s.y) > 2) s.y = el.scrollTop; // người dùng vừa cuộn tay → bám theo vị trí mới
      const max = el.scrollHeight - el.clientHeight;
      if (s.y >= max - 1) { // tới cuối: nghỉ một lúc rồi quay lại đầu
        if (!s.end) { s.end = true; s.wait = now + END_WAIT_MS; return; }
        s.end = false; s.y = 0; el.scrollTop = 0; s.wait = now + END_WAIT_MS / 2; return;
      }
      s.y = Math.min(max, s.y + SPEED * dt);
      el.scrollTop = s.y;
    });
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
