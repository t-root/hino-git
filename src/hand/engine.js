// Bộ máy nhận diện cử chỉ chuột — port từ hand_control/handcontrol/gestures/engine.py
// Đầu vào: danh sách bàn tay, mỗi tay 21 điểm [x, y] chuẩn hoá 0..1 theo ảnh camera GỐC (chưa lật gương).
// Sự kiện: move | down | up | click | right_click | scroll | zoom (toạ độ chuẩn hoá 0..1 trên màn hình).
const WRIST = 0, THUMB_TIP = 4, INDEX_TIP = 8, MIDDLE_TIP = 12, MIDDLE_MCP = 9;
const FINGER_TIPS = [8, 12, 16, 20];
const OTHER_FINGERS = { middle: [11, 12], ring: [15, 16], pinky: [19, 20] };
const OTHER_ON = { middle: 0.38, ring: 0.38, pinky: 0.38 };
const OTHER_OFF = { middle: 0.48, ring: 0.48, pinky: 0.48 };

export const defaultConfig = {
  pinchOn: 0.32, pinchOff: 0.42, margin: 0.1, holdTime: 1.5, dragDist: 0.025, zoomDeadzone: 0.01,
  lostTimeout: 0.35, minCutoff: 1.0, beta: 4.0, moveDead: 0.004, mirror: true, pinchFrames: 2,
  scrollDead: 0.04, scrollSpeed: 60.0, twoFrames: 4, curlRatio: 1.25, twoRatio: 1.4,
};

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], (a[2] || 0) - (b[2] || 0));
const clamp01 = (v) => Math.min(1, Math.max(0, v));

class OneEuro {
  constructor(minCutoff, beta, dCutoff = 1.0) {
    Object.assign(this, { minCutoff, beta, dCutoff });
    this.reset();
  }
  reset() { this.x = null; this.t = null; this.dx = 0; }
  static alpha(cutoff, dt) { const tau = 1 / (2 * Math.PI * cutoff); return 1 / (1 + tau / dt); }
  filter(x, t) {
    if (this.x === null || this.t === null || t <= this.t) { this.x = x; this.t = t; this.dx = 0; return x; }
    const dt = t - this.t;
    const dx = (x - this.x) / dt;
    this.dx += OneEuro.alpha(this.dCutoff, dt) * (dx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += OneEuro.alpha(cutoff, dt) * (x - this.x);
    this.t = t;
    return this.x;
  }
}

export class GestureEngine {
  constructor(cfg = {}) {
    this.cfg = { ...defaultConfig, ...cfg };
    this.fx = new OneEuro(this.cfg.minCutoff, this.cfg.beta);
    this.fy = new OneEuro(this.cfg.minCutoff, this.cfg.beta);
    this.prev = [];
    this.hist = [];
    this.nextId = 0;
    this.primaryId = null;
    this.twoHandsUntil = 0;
    this.lastPos = [0.5, 0.5];
    this.prevT = 0; this.lastSeen = 0; this.t0 = 0; this.pos0 = [0.5, 0.5];
    this.resetMulti();
  }

  resetMulti() {
    this.state = 'idle'; // idle | pending | drag | zoom | vscroll
    this.waitRelease = false; this.pinchCnt = 0; this.zoomPrev = null; this.zoomAcc = 1; this.zoomLost = 0;
    this.msOrigin = null; this.twoCnt = 0; this.twoLost = 0; this.touchFreeze = null; this.otherUntil = 0;
  }

  map(p) {
    let [x, y] = p;
    if (this.cfg.mirror) x = 1 - x;
    const m = this.cfg.margin, s = 1 - 2 * m;
    return [clamp01((x - m) / s), clamp01((y - m) / s)];
  }

  build(rawHands, now = 0) {
    const c = this.cfg;
    if (rawHands.length > 1) this.twoHandsUntil = now + 0.25;
    const usePinchPt = rawHands.length > 1 || (now > 0 && now < this.twoHandsUntil);
    const hands = rawHands.map((lm) => {
      const size = Math.max(dist(lm[WRIST], lm[MIDDLE_MCP]), 1e-6);
      const size3 = Math.max(dist3(lm[WRIST], lm[MIDDLE_MCP]), 1e-6);
      const otherR = {};
      for (const [f, ids] of Object.entries(OTHER_FINGERS)) {
        otherR[f] = Math.min(...ids.map((id) => dist3(lm[THUMB_TIP], lm[id]))) / size3;
      }
      const h = {
        lm, wrist: this.map(lm[WRIST]),
        rIndex: dist(lm[THUMB_TIP], lm[INDEX_TIP]) / size,
        rIndex3: dist3(lm[THUMB_TIP], lm[INDEX_TIP]) / size3,
        rMiddle: dist(lm[THUMB_TIP], lm[MIDDLE_TIP]) / size,
        rRing: dist(lm[THUMB_TIP], lm[16]) / size,
        rPinky: dist(lm[THUMB_TIP], lm[20]) / size,
        otherR,
        minOther: Math.min(otherR.middle, otherR.ring, otherR.pinky),
      };
      // con trỏ: trung bình khớp gốc trỏ/giữa/nhẫn (xương bàn tay, không rung khi co ngón) đẩy thêm 8% theo hướng cổ tay -> gốc ngón để sát các ngón nhất
      const mx = (lm[5][0] + lm[9][0] + lm[13][0]) / 3, my = (lm[5][1] + lm[9][1] + lm[13][1]) / 3;
      h.palm = this.map([mx + (mx - lm[WRIST][0]) * 0.08, my + (my - lm[WRIST][1]) * 0.08]); // điểm ổn định (không đổi khi chụm)
      h.pp = this.map([(lm[THUMB_TIP][0] + lm[INDEX_TIP][0]) / 2, (lm[THUMB_TIP][1] + lm[INDEX_TIP][1]) / 2]); // điểm chụm (giữa đầu cái & trỏ)
      // 2 tay: dùng h.pp (giữ thêm 0.25s chống giật khi tay thứ 2 chập chờn 1-2 khung) để 2 con trỏ chụm sát đúng tâm điểm muốn zoom
      h.point = usePinchPt ? h.pp : h.palm;
      h.ratios = FINGER_TIPS.map((t) => dist(lm[t], lm[WRIST]) / size);
      h.vpoint = this.map([(lm[INDEX_TIP][0] + lm[MIDDLE_TIP][0]) / 2, (lm[INDEX_TIP][1] + lm[MIDDLE_TIP][1]) / 2]);
      return h;
    });
    // ghép tay hiện tại với tay khung trước theo kiểu 1-1 (gần nhất trước) để trạng thái chụm của tay này không "dính" sang tay kia khi hai tay gần nhau
    const pairs = [];
    hands.forEach((h, i) => this.prev.forEach((p, j) => { const d = dist(p.wrist, h.wrist); if (d <= 0.25) pairs.push([d, i, j]); }));
    pairs.sort((x, y) => x[0] - y[0]);
    const usedH = new Set(), usedP = new Set();
    const applyState = (h, prev) => {
      h.id = prev ? prev.id : ++this.nextId;
      const touch = {};
      for (const f of Object.keys(OTHER_FINGERS)) {
        touch[f] = h.otherR[f] < (prev?.touch?.[f] ? OTHER_OFF[f] : OTHER_ON[f]);
      }
      h.touch = touch;
      const rawOther = touch.middle || touch.ring || touch.pinky;
      h.touchOther = rawOther && h.minOther < h.rIndex3 * 1.05; // chỉ chặn chụm trỏ khi ngón khác thực sự gần ngang/hơn ngón trỏ (tránh chặn nhầm khi chụm 2 tay)
      h.pinchIdx = !h.touchOther && h.rIndex3 < (prev?.pinchIdx ? c.pinchOff : c.pinchOn);
      h.pinchMid = h.rMiddle < (prev?.pinchMid ? c.pinchOff : c.pinchOn) && h.rIndex > c.pinchOff;
      // giơ 2 ngón (trỏ + giữa duỗi, áp út + út cụp): khi cụp 2 ngón kia ngón cái tự nhiên tì lên áp út/út, nên chỉ cần ngón cái không chụm vào trỏ/giữa
      const freeTwo = h.rIndex > c.pinchOff && h.rMiddle > c.pinchOff;
      const extR = prev?.two ? c.twoRatio - 0.15 : c.twoRatio;
      const curlR = prev?.two ? c.curlRatio + 0.15 : c.curlRatio;
      h.two = h.ratios[0] > extR && h.ratios[1] > extR && h.ratios[2] < curlR && h.ratios[3] < curlR && freeTwo;
    };
    for (const [, i, j] of pairs) {
      if (usedH.has(i) || usedP.has(j)) continue;
      usedH.add(i); usedP.add(j);
      applyState(hands[i], this.prev[j]);
    }
    hands.forEach((h, i) => {
      if (usedH.has(i)) return;
      applyState(h, null);
    });
    return hands;
  }

  update(rawHands, now) {
    const ev = [];
    const dt = this.prevT ? Math.min(Math.max(now - this.prevT, 0), 0.1) : 0.033;
    this.prevT = now;
    const hands = this.build(rawHands, now);
    this.prev = hands;

    if (!hands.length) {
      if (this.state !== 'idle' && now - this.lastSeen > this.cfg.lostTimeout) {
        this.release(ev); this.fx.reset(); this.fy.reset(); this.primaryId = null;
      }
      return ev;
    }
    this.lastSeen = now;
    const pinched = hands.filter((h) => h.pinchIdx);
    if (!pinched.length && this.state === 'zoom') this.resetMulti();

    // hai tay cùng chụm: thu phóng (cho phép rớt thoáng tối đa 3 khung để zoom 2 tay không bị ngắt quãng)
    if (pinched.length >= 2 && ['idle', 'pending', 'drag', 'zoom'].includes(this.state)) {
      const [a, b] = pinched;
      const d = Math.max(dist(a.pp, b.pp), 1e-4);
      const cx = (a.pp[0] + b.pp[0]) / 2, cy = (a.pp[1] + b.pp[1]) / 2;
      this.zoomLost = 0;
      if (this.state !== 'zoom') {
        if (this.state === 'drag') ev.push({ kind: 'up', x: this.lastPos[0], y: this.lastPos[1] }); // tay thứ nhất đang kéo: nhả trước khi vào chế độ zoom
        this.state = 'zoom'; this.zoomPrev = d; this.zoomAcc = 1;
        ev.push({ kind: 'move', x: cx, y: cy });
      } else {
        this.zoomAcc *= d / this.zoomPrev; this.zoomPrev = d;
        if (Math.abs(this.zoomAcc - 1) >= this.cfg.zoomDeadzone) {
          ev.push({ kind: 'zoom', x: cx, y: cy, value: this.zoomAcc }); this.zoomAcc = 1;
        }
      }
      this.lastPos = [cx, cy];
      return ev;
    }
    if (this.state === 'zoom') {
      if (hands.length >= 2 && ++this.zoomLost <= 3) return ev;
      this.zoomLost = 0; this.state = 'idle'; this.waitRelease = true; this.fx.reset(); this.fy.reset(); this.hist = [];
    }

    // Giữ cố định tay chính theo ID bền vững (tránh nhảy con trỏ khi MediaPipe đảo thứ tự mảng 2 tay giữa các khung hình)
    const curPrimary = hands.find((x) => x.id === this.primaryId) || null;
    let h = curPrimary;
    if (pinched.length === 1) {
      // Nếu đang không kéo/cuộn bằng tay chính thì ưu tiên tay đang chụm
      if (!curPrimary || this.state === 'idle') h = pinched[0];
    } else if (!h) {
      h = hands.find((x) => x.two) || hands.reduce((m, x) => (dist(x.point, this.lastPos) < dist(m.point, this.lastPos) ? x : m));
    } else if (this.state === 'idle' && !h.two) {
      const scrollingHand = hands.find((x) => x.two);
      if (scrollingHand) h = scrollingHand;
    }
    if (h.id !== this.primaryId) {
      this.primaryId = h.id;
      this.fx.reset(); this.fy.reset(); this.hist = [];
      this.touchFreeze = null; this.pinchCnt = 0; this.twoCnt = 0;
    }
    return this.updateOne(h, now, dt, ev);
  }

  single(h, now, ev) {
    const c = this.cfg;
    const px = this.fx.filter(h.point[0], now), py = this.fy.filter(h.point[1], now);
    const raw = [px, py];
    this.hist.push(raw); if (this.hist.length > 6) this.hist.shift();
    if (h.touchOther) this.otherUntil = now + 0.18; // vừa chạm giữa/áp út/út: chặn click giả khi ngón cái lướt qua ngón trỏ lúc nhả ra
    const idxBlocked = h.touchOther || now < this.otherUntil;
    this.pinchCnt = h.pinchIdx && !idxBlocked ? this.pinchCnt + 1 : 0;
    // con trỏ ở đầu ngón cái nên lúc chụm ngón cái dịch về phía ngón trỏ: trong lúc chờ (pending) đóng băng con trỏ tại chỗ trước khi chụm để click không bị lệch
    let pos = raw;
    if (this.state === 'idle') {
      if (h.pinchIdx && !idxBlocked && this.pinchCnt >= c.pinchFrames) {
        this.touchFreeze = null;
        this.state = 'pending'; this.t0 = now; this.pos0 = raw; this.palm0 = h.palm; this.frozen = this.safePos();
        pos = this.frozen;
      } else if (idxBlocked) {
        // đang chạm ngón cái vào giữa/áp út/út: đóng băng con trỏ tại chỗ để co ngón không làm nhảy con trỏ (chỉ mở khoá nếu thực sự di chuyển cả bàn tay)
        if (!this.touchFreeze) this.touchFreeze = { pos: this.lastPos, palm: h.palm };
        if (dist(h.palm, this.touchFreeze.palm) < c.dragDist) pos = this.touchFreeze.pos;
        else this.touchFreeze = null;
      } else {
        this.touchFreeze = null;
        if (dist(raw, this.lastPos) < c.moveDead) pos = this.lastPos; // vùng chết nhỏ khử rung landmark khi tay đứng yên
      }
    } else if (this.state === 'pending') {
      pos = this.frozen;
      if (h.touchOther) { this.state = 'idle'; this.pinchCnt = 0; this.lastPos = pos; return ev; } // ngón cái chỉ lướt qua trỏ để chạm giữa/áp út/út: huỷ pending, KHÔNG phát click
      if (!h.pinchIdx) { ev.push({ kind: 'move', x: pos[0], y: pos[1] }); ev.push({ kind: 'click', x: pos[0], y: pos[1] }); this.lastPos = pos; this.state = 'idle'; return ev; }
      if (now - this.t0 >= c.holdTime || dist(h.palm, this.palm0) > c.dragDist) { ev.push({ kind: 'move', x: pos[0], y: pos[1] }); ev.push({ kind: 'down', x: pos[0], y: pos[1] }); this.state = 'drag'; this.lastPos = pos; return ev; }
    } else if (this.state === 'drag') {
      if (!h.pinchIdx) { ev.push({ kind: 'move', x: px, y: py }); ev.push({ kind: 'up', x: px, y: py }); this.state = 'idle'; this.lastPos = raw; return ev; }
    }
    ev.push({ kind: 'move', x: pos[0], y: pos[1] });
    this.lastPos = pos;
    return ev;
  }

  safePos() { return this.hist.length ? this.hist[0] : this.lastPos; }

  reset() { const ev = []; this.release(ev); this.fx.reset(); this.fy.reset(); return ev; }

  updateOne(h, now, dt, ev) {
    const c = this.cfg;
    this.twoCnt = h.two ? this.twoCnt + 1 : 0;

    if (this.state === 'vscroll') {
      if (!h.two) {
        if (++this.twoLost <= 2) return ev; // chống rớt chế độ cuộn khi nghiêng tay thoáng 1-2 khung
        this.msOrigin = null; this.twoLost = 0; this.state = 'idle'; this.waitRelease = true; return ev;
      }
      this.twoLost = 0;
      const axis = (o) => Math.sign(o) * Math.max(0, Math.abs(o) - c.scrollDead);
      const sx = axis(h.vpoint[0] - this.msOrigin[0]), sy = axis(h.vpoint[1] - this.msOrigin[1]);
      if (sx || sy) { const k = c.scrollSpeed * dt; ev.push({ kind: 'scroll', x: sx * k, y: -sy * k }); }
      return ev;
    }
    if (this.waitRelease) {
      if (h.pinchIdx || h.pinchMid) return ev;
      this.waitRelease = false;
    }
    if (this.state === 'idle' && h.two) {
      this.pinchCnt = 0;
      if (this.twoCnt >= c.twoFrames) {
        this.state = 'vscroll'; this.twoLost = 0; this.msOrigin = h.vpoint;
      }
      return ev;
    }
    return this.single(h, now, ev);
  }

  release(ev) {
    if (this.state === 'drag') ev.push({ kind: 'up', x: this.lastPos[0], y: this.lastPos[1] });
    this.resetMulti();
  }
}
