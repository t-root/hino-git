// HINO thu nhỏ: cùng khối lõi với HINO ở trang chủ (các đường cong điện trong khối tứ diện, tự xoay 3 trục), vẽ bằng canvas 2D, nằm trong vỏ lục giác
const RC = 3.8, INR = RC / 3;
const NORM_U = [[-1, -1, -1], [-1, 1, 1], [1, -1, 1], [1, 1, -1]].map((v) => v.map((c) => c / Math.sqrt(3)));
const TIPS = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]].map((v) => v.map((c) => (c / Math.sqrt(3)) * RC));
const clampIn = (p) => { const m = Math.max(...NORM_U.map((n) => p[0] * n[0] + p[1] * n[1] + p[2] * n[2])); if (m <= INR) return p; const k = INR / m; return [p[0] * k, p[1] * k, p[2] * k]; };
function randPoint() {
  if (Math.random() < 0.5) {
    const tip = TIPS[Math.floor(Math.random() * 4)], t = Math.pow(Math.random(), 1.8) * 0.75, j = 0.6 * t * RC;
    return clampIn(tip.map((c) => c * (1 - t) + (Math.random() * 2 - 1) * j));
  }
  let d, l;
  do { d = [Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1]; l = Math.hypot(...d); } while (l > 1 || l < 0.01);
  d = d.map((c) => c / l);
  const m = Math.max(...NORM_U.map((n) => d[0] * n[0] + d[1] * n[1] + d[2] * n[2]));
  return d.map((c) => c * (INR / m) * (0.9 + 0.2 * Math.random()));
}
function crPoint(P, t) {
  const n = P.length, f = t * n, i = Math.floor(f) % n, u = f - Math.floor(f);
  const p0 = P[(i - 1 + n) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n], u2 = u * u, u3 = u2 * u;
  return [0, 1, 2].map((k) => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * u + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * u2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * u3));
}

export function createHinoMini(size = 44) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cv = document.createElement('canvas');
  cv.className = 'hn-core-cv';
  cv.width = cv.height = Math.round(size * dpr);
  cv.style.width = cv.style.height = size + 'px';
  const ctx = cv.getContext('2d');
  const TOTAL = 28, DENSE = 90;
  const curves = Array.from({ length: TOTAL }, (_, i) => {
    const ctrl = Array.from({ length: 6 + (i % 4) }, randPoint), dense = [], cum = [0];
    for (let k = 0; k <= DENSE; k++) {
      const p = clampIn(crPoint(ctrl, k === DENSE ? 0.999999 : k / DENSE)); dense.push(p);
      if (k > 0) { const q = dense[k - 1]; cum.push(cum[k - 1] + Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])); }
    }
    return { dense, cum, total: cum[DENSE], speed: 0.12 + Math.random() * 0.22, offset: Math.random(), tailLen: 0.18 + Math.random() * 0.2, alpha: i % 2 ? 0.65 : 0.95 };
  });
  const pointAt = (c, u) => {
    const target = u * c.total; let lo = 0, hi = DENSE;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (c.cum[mid] < target) lo = mid + 1; else hi = mid; }
    const i = Math.max(1, lo), a = c.dense[i - 1], b = c.dense[i], t = (target - c.cum[i - 1]) / (c.cum[i] - c.cum[i - 1] || 1);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  };
  const S = cv.width, H = S / 2, K = (S * 0.5) / RC * 0.82;
  const accent = () => getComputedStyle(cv).getPropertyValue('--ac').trim() || '#00ff66';
  function frame(ms) {
    if (!cv.isConnected) { if (cv.__stop) return; requestAnimationFrame(frame); return; }
    const t = ms / 1000, ax = t * 0.23, ay = t * 0.35, az = t * 0.17;
    const cx = Math.cos(ax), sx = Math.sin(ax), cy = Math.cos(ay), sy = Math.sin(ay), cz = Math.cos(az), sz = Math.sin(az);
    const proj = (p) => { // xoay Euler (x, y, z) rồi chiếu trực giao
      let [x, y, z] = p;
      [y, z] = [y * cx - z * sx, y * sx + z * cx];
      [x, z] = [x * cy + z * sy, -x * sy + z * cy];
      [x, y] = [x * cz - y * sz, x * sz + y * cz];
      return [H + x * K, H - y * K];
    };
    ctx.clearRect(0, 0, S, S);
    // vỏ lục giác
    const R = S * 0.48; ctx.beginPath();
    for (let k = 0; k < 6; k++) { const a = Math.PI / 6 + (k * Math.PI) / 3; ctx[k ? 'lineTo' : 'moveTo'](H + R * Math.cos(a), H + R * Math.sin(a)); }
    ctx.closePath(); ctx.fillStyle = 'rgba(0,255,102,.05)'; ctx.fill(); ctx.strokeStyle = accent(); ctx.lineWidth = 1.5 * dpr; ctx.stroke();
    ctx.globalCompositeOperation = 'lighter'; ctx.lineWidth = dpr * 0.8; ctx.lineJoin = 'round';
    for (const c of curves) {
      const step = Math.floor(DENSE / 24); ctx.beginPath(); ctx.strokeStyle = 'rgba(255,255,255,.12)';
      for (let k = 0; k <= DENSE; k += step) { const [x, y] = proj(c.dense[k]); ctx[k ? 'lineTo' : 'moveTo'](x, y); }
      ctx.stroke();
      const head = (t * c.speed + c.offset) % 1; ctx.beginPath(); ctx.strokeStyle = `rgba(255,255,255,${c.alpha})`;
      for (let k = 0; k <= 12; k++) { const [x, y] = proj(pointAt(c, (((head - c.tailLen * (1 - k / 12)) % 1) + 1) % 1)); ctx[k ? 'lineTo' : 'moveTo'](x, y); }
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  return cv;
}
