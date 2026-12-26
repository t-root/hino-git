// CODE_UNIVERSE: các dự án trôi nổi trong không gian 3D (Three.js). Kéo để xoay, cuộn để bay, bấm tên dự án để vào.
import * as THREE from 'three';
import { CSS3DRenderer, CSS3DObject } from './css3d.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';

const PALETTE = ['#00ff66', '#ff6a00', '#3aa0ff', '#d946ef', '#ffd23a', '#2de2e6', '#ff4d6d'];

// Font của dự án: ct-squarefont (khai báo @font-face trong style.css)
const FONT = '"ct-squarefont", "ct-squarefont-vn", Consolas, "Courier New", monospace';

function makeLabel(title, sub, color, big) {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  const f1 = big ? 64 : 48, f2 = 22;
  ctx.font = `bold ${f1}px ${FONT}`;
  const w1 = ctx.measureText(title).width;
  ctx.font = `${f2}px ${FONT}`;
  const w2 = sub ? ctx.measureText(sub).width : 0;
  const pad = 24;
  c.width = Math.ceil(Math.max(w1, w2) + pad * 2);
  c.height = f1 + (sub ? f2 + 14 : 0) + pad * 2;
  const W = c.width, H = c.height, Q = Math.max(1, Math.min(3, 4096 / W)); // vẽ ở độ phân giải gấp 3 để chữ nét khi phóng to/thu nhỏ
  c.width = W * Q; c.height = H * Q; ctx.scale(Q, Q);
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  ctx.shadowColor = color; ctx.shadowBlur = 14;
  ctx.fillStyle = color;
  ctx.font = `bold ${f1}px ${FONT}`;
  ctx.fillText(title, W / 2, pad);
  if (sub) { ctx.shadowBlur = 4; ctx.globalAlpha = 0.7; ctx.font = `${f2}px ${FONT}`; ctx.fillText(sub, W / 2, pad + f1 + 10); }
  if (big) { // khung ngoặc góc kiểu bản đồ mạch
    const m = 8, arm = 26;
    ctx.shadowBlur = 8; ctx.globalAlpha = 1; ctx.strokeStyle = color; ctx.lineWidth = 3;
    ctx.beginPath();
    for (const [x, y, dx, dy] of [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]]) {
      ctx.moveTo(x + dx * arm, y); ctx.lineTo(x, y); ctx.lineTo(x, y + dy * arm);
    }
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return { tex, aspect: W / H };
}

export function initUniverse() {
  const canvas = document.createElement('canvas');
  canvas.id = 'bg3d';
  document.body.prepend(canvas);
  let renderer = null, contextLost = false;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'default' });
  } catch {
    try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false }); } catch { renderer = null; }
  }
  if (renderer) {
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setClearColor(0x000000, 1);
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); contextLost = true; });
    canvas.addEventListener('webglcontextrestored', () => { contextLost = false; });
  } else {
    canvas.remove();
  }
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(65, 1, 0.1, 30000);
  const HOME_Z = 56;
  camera.position.set(0, 0, HOME_Z);
  const world = new THREE.Group();
  scene.add(world);

  // ===== HINO: khối lập phương các đường cong điện (theo electric-cube-curved) ở trung tâm =====
  const TOTAL = 90, DENSE = 240;
  // Khối tứ diện đều (Pyraminx) làm vùng chứa: điểm điều khiển dồn về 4 ngọn, đường cong bị ép nằm trong khối
  const RC = 3.8, INR = RC / 3;
  const NORM_U = [[-1, -1, -1], [-1, 1, 1], [1, -1, 1], [1, 1, -1]].map((v) => v.map((c) => c / Math.sqrt(3)));
  const TIPS = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]].map((v) => v.map((c) => (c / Math.sqrt(3)) * RC));
  function clampIn(p) {
    const m = Math.max(...NORM_U.map((n) => p[0] * n[0] + p[1] * n[1] + p[2] * n[2]));
    if (m <= INR) return p;
    const k = INR / m;
    return [p[0] * k, p[1] * k, p[2] * k];
  }
  function randPoint() {
    if (Math.random() < 0.5) {
      const tip = TIPS[Math.floor(Math.random() * 4)];
      const t = Math.pow(Math.random(), 1.8) * 0.75, j = 0.6 * t * RC;
      return clampIn(tip.map((c) => c * (1 - t) + (Math.random() * 2 - 1) * j));
    }
    let d, l;
    do { d = [Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1]; l = Math.hypot(...d); } while (l > 1 || l < 0.01);
    d = d.map((c) => c / l);
    const m = Math.max(...NORM_U.map((n) => d[0] * n[0] + d[1] * n[1] + d[2] * n[2]));
    const r = (INR / m) * (0.9 + 0.2 * Math.random());
    return d.map((c) => c * r);
  }
  function crPoint(P, t) {
    const n = P.length, f = t * n, i = Math.floor(f) % n, u = f - Math.floor(f);
    const p0 = P[(i - 1 + n) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
    const u2 = u * u, u3 = u2 * u;
    return [0, 1, 2].map((k) => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * u + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * u2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * u3));
  }
  const core = new THREE.Group();
  core.scale.setScalar(2.1);
  world.add(core);
  const curves = [];
  const glow = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };
  for (let i = 0; i < TOTAL; i++) {
    const ctrl = Array.from({ length: 6 + (i % 4) }, () => randPoint());
    const dense = [], cum = [0];
    for (let k = 0; k <= DENSE; k++) {
      const p = clampIn(crPoint(ctrl, k === DENSE ? 0.999999 : k / DENSE));
      dense.push(p);
      if (k > 0) { const q = dense[k - 1]; cum.push(cum[k - 1] + Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])); }
    }
    const orbitPts = Array.from({ length: 49 }, (_, k) => new THREE.Vector3(...clampIn(crPoint(ctrl, Math.min(k / 48, 0.999999)))));
    core.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(orbitPts), new THREE.LineBasicMaterial({ color: 0xffffff, opacity: 0.12, ...glow })));
    const tailGeo = new THREE.BufferGeometry();
    tailGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(15 * 3), 3));
    const tail = new THREE.Line(tailGeo, new THREE.LineBasicMaterial({ color: 0xffffff, opacity: i % 2 ? 0.65 : 0.95, ...glow }));
    tail.frustumCulled = false;
    core.add(tail);
    curves.push({ dense, cum, total: cum[DENSE], tail, speed: 0.12 + Math.random() * 0.22, offset: Math.random(), tailLen: 0.18 + Math.random() * 0.2 });
  }
  function pointAt(c, u) {
    const target = u * c.total;
    let lo = 0, hi = DENSE;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (c.cum[mid] < target) lo = mid + 1; else hi = mid; }
    const i = Math.max(1, lo), a = c.dense[i - 1], b = c.dense[i];
    const t = (target - c.cum[i - 1]) / (c.cum[i] - c.cum[i - 1] || 1);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }
  function updateCore(t) {
    core.rotation.set(t * 0.23, t * 0.35, t * 0.17); // tự xoay đa chiều trên 3 trục như bản gốc
    for (const c of curves) {
      const head = (t * c.speed + c.offset) % 1;
      const arr = c.tail.geometry.attributes.position.array;
      for (let k = 0; k <= 14; k++) {
        const p = pointAt(c, (((head - c.tailLen * (1 - k / 14)) % 1) + 1) % 1);
        arr[k * 3] = p[0]; arr[k * 3 + 1] = p[1]; arr[k * 3 + 2] = p[2];
      }
      c.tail.geometry.attributes.position.needsUpdate = true;
    }
  }

  // ===== Dây liên kết kiểu bản đồ mạch: đi thẳng theo trục, cua vát 45°, xung điện chạy dọc dây =====
  const tethers = [];
  const lineMats = [];
  function chamfer(pts, c) {
    const out = [pts[0]];
    for (let k = 1; k < pts.length - 1; k++) {
      const a = pts[k - 1], p = pts[k], n = pts[k + 1];
      const d1 = p.clone().sub(a), d2 = n.clone().sub(p);
      const r = Math.min(c, d1.length() / 2, d2.length() / 2);
      out.push(p.clone().sub(d1.normalize().multiplyScalar(r)), p.clone().add(d2.normalize().multiplyScalar(r)));
    }
    out.push(pts[pts.length - 1]);
    return out;
  }
  function route(sprite, i) {
    const end = sprite.position;
    const ly = (((i * 5) % 7) - 3) * 0.9, lz = (((i * 3) % 7) - 3) * 0.9; // mỗi dây ra khỏi HINO ở một làn riêng
    const hh = sprite.scale.y / 2 + 0.5;
    const ty = end.y > ly ? end.y - hh : end.y + hh; // đi vào nhãn từ phía mặt tới trục chính
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    const raw = i % 2 === 0
      ? [V(0, ly, lz), V(end.x, ly, lz), V(end.x, ly, end.z), V(end.x, ty, end.z)]
      : [V(0, ly, lz), V(0, ly, end.z), V(end.x, ly, end.z), V(end.x, ty, end.z)];
    const clean = raw.filter((p, k) => k === 0 || p.distanceTo(raw[k - 1]) > 0.01);
    return chamfer(clean, 2.2);
  }
  function addTether(sprite, i) {
    const pts = route(sprite, i);
    const flat = pts.flatMap((p) => [p.x, p.y, p.z]);
    let total = 0;
    for (let k = 1; k < pts.length; k++) total += pts[k].distanceTo(pts[k - 1]);
    const col = new THREE.Color(sprite.userData.color);
    const baseMat = new LineMaterial({ color: col, linewidth: 1.6, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending });
    const pulseMat = new LineMaterial({ color: col.clone().lerp(new THREE.Color(1, 1, 1), 0.55), linewidth: 3, transparent: true, opacity: 1, depthWrite: false, blending: THREE.AdditiveBlending, dashed: true, dashSize: Math.min(9, total * 0.3), gapSize: total * 2 });
    baseMat.resolution.set(innerWidth, innerHeight); pulseMat.resolution.set(innerWidth, innerHeight);
    lineMats.push(baseMat, pulseMat);
    const geo = new LineGeometry(); geo.setPositions(flat);
    const base = new Line2(geo, baseMat); base.computeLineDistances();
    const pulse = new Line2(geo, pulseMat); pulse.computeLineDistances();
    base.frustumCulled = pulse.frustumCulled = false;
    world.add(base, pulse);
    tethers.push({ sprite, i, geo, nseg: pts.length - 1, base, pulse, baseMat, pulseMat, total, speed: 0.12 + Math.random() * 0.1, offset: Math.random() });
  }
  function clearTethers() {
    tethers.splice(0).forEach((t) => {
      world.remove(t.base, t.pulse); t.base.geometry.dispose();
      t.baseMat.dispose(); t.pulseMat.dispose();
      lineMats.splice(lineMats.indexOf(t.baseMat), 1); lineMats.splice(lineMats.indexOf(t.pulseMat), 1);
    });
  }
  function updateTethers(t) {
    for (const th of tethers) {
      th.pulseMat.dashOffset = -(((t * th.speed + th.offset) % 1) * (th.total + 9)) + 9; // xung chạy từ HINO ra dự án
      if (!still) { // dây nối bám theo nhãn đang trôi: ghi lại toạ độ vào buffer sẵn có (không cấp phát lại)
        const pts = route(th.sprite, th.i);
        if (pts.length - 1 === th.nseg) {
          const ar = th.geo.attributes.instanceStart.data;
          for (let k = 0; k < th.nseg; k++) { const a = pts[k], b = pts[k + 1]; ar.array.set([a.x, a.y, a.z, b.x, b.y, b.z], k * 6); }
          ar.needsUpdate = true;
        }
      }
      const o = th.sprite.material.opacity;
      th.baseMat.opacity = 0.4 * o; th.pulseMat.opacity = o;
    }
  }

  const sprites = [];
  const u = { onPick: null, mode: 'home', query: '', flat: true };
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2(9, 9);
  let hovered = null, hoveredNode = null;

  function addLabel(title, sub, color, height, repo, position) {
    const { tex, aspect } = makeLabel(title, sub, color, !!repo);
    height = Math.min(height, 16 / aspect); // tên dài không được tràn sang dự án bên cạnh
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 1 });
    const s = new THREE.Sprite(mat);
    s.scale.set(height * aspect, height, 1);
    s.position.copy(position);
    s.userData = { title, sub, color, repo, height, base: s.scale.clone(), baseOpacity: mat.opacity, text: (title + ' ' + (repo?.description || '')).toLowerCase(), target: mat.opacity };
    world.add(s); sprites.push(s);
    return s;
  }

  let lastRepos = [], lastXs = 0;
  const widthFactor = () => Math.min(1.5, Math.max(0.75, (innerWidth / innerHeight) * 0.85)); // màn hình hẹp => bố cục gọn lại
  u.setCoreScale = (k) => core.scale.setScalar(2.1 * k);
  u.coreRadiusPx = () => (core.scale.x * innerHeight) / (2 * HOME_Z * fovTan()); // bán kính hiển thị của HINO ở mức zoom chuẩn (px) — không bị lệch khi đang zoom/resize
  u.setRepos = (repos, force) => {
    if (!force && repos === lastRepos && lastRepos.length) return; // đã dựng rồi: giữ nguyên để các không gian đang mở không bị xáo trộn
    lastRepos = repos; const xs = (lastXs = widthFactor());
    clearTethers();
    sprites.filter((s) => s.userData.repo).forEach((s) => { world.remove(s); sprites.splice(sprites.indexOf(s), 1); });
    if (u.flat) { u.search(u.query); return; } // repo hiển thị dạng danh sách 2D ngoài khung 3D: vũ trụ chỉ còn HINO ở giữa
    const langColor = {};
    const asp = Math.min(2.2, Math.max(0.6, innerWidth / innerHeight));
    const DEPTH = 12; // nhãn nằm trên vỏ cầu quanh HINO: có cái ở trước, có cái ở sau, mọi hướng
    const items = repos.map((r, i) => {
      const lang = r.language || 'repo';
      langColor[lang] = '#00ff66'; // một màu duy nhất (xanh neon) cho toàn bộ nhãn và dây nối
      const n = repos.length, y = 1 - (2 * (i + 0.5)) / n, rad = Math.sqrt(1 - y * y), th = i * 2.399963;
      return addLabel(r.name, `(${lang.toUpperCase()})${r.private ? ' · PRIVATE' : ''}`, langColor[lang], 5.5, r,
        new THREE.Vector3(Math.cos(th) * rad * 30 * asp, y * 17, Math.sin(th) * rad * DEPTH));
    });
    // giãn nhãn theo toạ độ chiếu lên màn hình (tính đúng khoảng cách camera) tới khi không còn chồng lấn, rồi lùi camera cho vừa tất cả.
    // Chạy 2 lượt vì khoảng cách camera phụ thuộc kết quả bố cục.
    const halfT = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const M = 5.5; // chừa đủ chỗ cho nhãn trôi nổi mà không chạm nhau
    let D = 70;
    for (let pass = 0; pass < 2; pass++) {
      const P = items.map((s) => { const k = D / (D - s.position.z); return { s, k, x: s.position.x * k, y: s.position.y * k, w: s.scale.x * k, h: s.scale.y * k }; });
      for (let it = 0; it < 800; it++) {
        let moved = false;
        for (let i = 0; i < P.length; i++) {
          const p = P[i];
          const cx = (p.w + 16) / 2 + M, cy = (p.h + 14) / 2 + M; // chừa chỗ cho HINO ở giữa
          if (Math.abs(p.x) < cx && Math.abs(p.y) < cy) {
            if (cx - Math.abs(p.x) < cy - Math.abs(p.y)) p.x += (p.x >= 0 ? 1 : -1) * (cx - Math.abs(p.x));
            else p.y += (p.y >= 0 ? 1 : -1) * (cy - Math.abs(p.y));
            moved = true;
          }
          for (let j = i + 1; j < P.length; j++) {
            const q = P[j];
            const dx = q.x - p.x, dy = q.y - p.y;
            const ox = (p.w + q.w) / 2 + M - Math.abs(dx), oy = (p.h + q.h) / 2 + M - Math.abs(dy);
            if (ox <= 0 || oy <= 0) continue;
            moved = true;
            if (ox < oy) { const s = (dx === 0 ? (i % 2 ? 1 : -1) : Math.sign(dx)) * ox / 2; p.x -= s; q.x += s; }
            else { const s = (dy === 0 ? (j % 2 ? 1 : -1) : Math.sign(dy)) * oy / 2; p.y -= s; q.y += s; }
          }
        }
        if (!moved) break;
      }
      let ex = 0, ey = 0;
      P.forEach((p) => { ex = Math.max(ex, Math.abs(p.x) + p.w / 2); ey = Math.max(ey, Math.abs(p.y) + p.h / 2); p.s.position.set(p.x / p.k, p.y / p.k, p.s.position.z); });
      // camera phải đủ xa để thấy hết (mép trên chừa chỗ cho bảng tìm kiếm)
      D = Math.min(190, Math.max(60, D * Math.max(ey / (D * halfT * 0.66), ex / (D * halfT * asp * 0.7))));
    }
    cam.homeZ = D;
    items.forEach((s, i) => { s.userData.home = s.position.clone(); s.userData.ph = [0, 1, 2, 3].map(() => Math.random() * 6.283); addTether(s, i); });
    items.forEach((s, i) => addTether(s, i));
    u.search(u.query);
  };

  const refreshLabels = () => sprites.forEach((s) => {
    const d = s.userData, { tex, aspect } = makeLabel(d.title, d.sub, d.color, !!d.repo);
    s.material.map?.dispose(); s.material.map = tex; s.material.needsUpdate = true;
    const h = Math.min(d.height, 16 / aspect);
    s.scale.set(h * aspect, h, 1); d.base = s.scale.clone();
  });
  Promise.all(['bold 48px "ct-squarefont"', '16px "ct-squarefont-vn"'].map((f) => document.fonts.load(f))).then(() => { nodeCache.clear(); spaces.forEach((s) => layoutGraph(s)); refreshLabels(); if (lastRepos.length) u.setRepos(lastRepos, true); }).catch(() => {}); // font tải xong => kích thước nhãn đổi => dàn lại bố cục

  u.search = (q) => {
    u.query = q.trim().toLowerCase();
    sprites.forEach((s) => { s.userData.target = !u.query || s.userData.text.includes(u.query) ? s.userData.baseOpacity : 0.07; });
  };
  u.matches = () => sprites.filter((s) => s.userData.repo && (!u.query || s.userData.text.includes(u.query)));

  // ----- điều khiển: kéo xoay, cuộn bay, di chuột parallax -----
  // ===== Panel HTML đặt trong không gian 3D (CSS3DRenderer): HUD, đăng nhập, không gian làm việc =====
  const css = new CSS3DRenderer();
  css.domElement.id = 'css3d';
  document.body.insertBefore(css.domElement, canvas.nextSibling);
  const panels = [];
  const fovTan = () => Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const pxScale = (d) => (2 * d * fovTan()) / innerHeight; // 1px màn hình tại khoảng cách d
  u.addPanel = (el, { pos = [0, 0, 0], dist = 0, billboard = false, parent = scene, rotY = 0, scale = 1, top = -1, bottom = -1 } = {}) => {
    const o = new CSS3DObject(el);
    o.position.set(...pos);
    o.rotation.y = rotY;
    o.userData = { dist, billboard, scale, top, bottom }; // top >= 0: ghim vào mép trên màn hình (cách top px), không đổi cỡ khi zoom
    o.scale.setScalar(dist ? pxScale(dist) : scale);
    parent.add(o);
    panels.push(o);
    return o;
  };
  u.removePanel = (o) => { o.parent?.remove(o); o.element.remove(); const k = panels.indexOf(o); if (k >= 0) panels.splice(k, 1); };

  // kéo thanh tiêu đề để dời panel tự do: trái/phải/lên/xuống theo mặt phẳng màn hình; lăn chuột khi đang kéo (hoặc Shift+kéo dọc) để lùi/tới
  // khung nào vừa chạm/kéo thì nổi lên trước mọi khung khác (không cần xoay để xem gốc)
  u.raisePanel = (o) => {
    const sib = panels.filter((p) => p.parent === o.parent && p !== o);
    const top = Math.max(-Infinity, ...sib.map((p) => p.position.z));
    if (o.position.z > top) return;
    o.position.z = top + 0.4;
    if (o.position.z > 8) { // nén lại thứ tự để độ sâu không trôi xa
      [...sib, o].sort((a, b) => a.position.z - b.position.z).forEach((p, i) => { p.position.z = 0.6 + i * 0.4; });
    }
  };
  u.makeDraggable = (o, handle, onMove, onDrop) => {
    o.element.addEventListener('pointerdown', () => u.raisePanel(o), true);
    const wp = new THREE.Vector3(), fwd = new THREE.Vector3(), rt = new THREE.Vector3(), upv = new THREE.Vector3();
    let st = null, swallow = false;
    handle.style.cursor = 'grab';
    handle.style.touchAction = 'none';
    const apply = () => { o.parent.worldToLocal(tmp.copy(wp)); o.position.copy(tmp); o.userData.moved = true; onMove?.(); };
    const wheel = (e) => { if (!st) return; e.preventDefault(); e.stopPropagation(); camera.getWorldDirection(fwd); wp.addScaledVector(fwd, e.deltaY * 0.02); apply(); };
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest?.('[data-x],button,a,input')) return; // bấm nút ✕/nút trên thanh tiêu đề: không bắt con trỏ để kéo, nếu không click bị chuyển hướng và nút không chạy
      o.getWorldPosition(wp);
      st = { x: e.clientX, y: e.clientY, n: 0 };
      try { handle.setPointerCapture(e.pointerId); } catch { /* sự kiện giả từ điều khiển tay không có con trỏ thật */ }
      handle.style.cursor = 'grabbing';
      addEventListener('wheel', wheel, { passive: false, capture: true });
    });
    handle.addEventListener('pointermove', (e) => {
      if (!st) return;
      if (e.pointerType !== 'touch' && e.buttons === 0) { end(e); return; } // mất sự kiện nhả chuột/tay: thôi kéo khung
      const dx = e.clientX - st.x, dy = e.clientY - st.y;
      st.x = e.clientX; st.y = e.clientY; st.n += Math.abs(dx) + Math.abs(dy);
      if (st.n < 4 && !swallow) return;
      swallow = true;
      camera.updateMatrixWorld();
      camera.getWorldDirection(fwd);
      rt.setFromMatrixColumn(camera.matrixWorld, 0);
      upv.setFromMatrixColumn(camera.matrixWorld, 1);
      if (e.shiftKey) wp.addScaledVector(fwd, -dy * 0.06);
      else { const k = pxScale(camera.position.distanceTo(wp)); wp.addScaledVector(rt, dx * k).addScaledVector(upv, -dy * k); }
      apply();
    });
    const end = (e) => {
      if (!st) return;
      const dragged = swallow;
      st = null;
      handle.style.cursor = 'grab';
      if (dragged) setTimeout(() => onDrop?.(), 0);
      removeEventListener('wheel', wheel, { capture: true });
      try { handle.releasePointerCapture(e.pointerId); } catch {}
      setTimeout(() => { swallow = false; }, 0);
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    handle.addEventListener('click', (e) => { if (swallow) { e.stopPropagation(); e.preventDefault(); } }, true);
  };

  // ===== Camera: home (parallax) | bg (login) | space (quay quanh không gian làm việc của một dự án) =====
  const mouse = { x: 0, y: 0 };
  const cam = { homeZ: HOME_Z, homeX: 0, homeY: 0, yaw: 0, pitch: 0.08, dist: 36, target: new THREE.Vector3() };
  const look = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const rt0 = new THREE.Vector3(), up0 = new THREE.Vector3();
  let drag = null, moved = 0, flying = null, space = null, snapCam = false;

  // bắt đầu kéo (xoay/cuộn không gian) từ nền HOẶC từ chỗ trống trên khung (không phải nút, ô nhập, danh sách, thanh tiêu đề) — dùng được cả với chuột lẫn tay điều khiển
  const touches = new Map(); let pinch = 0;
  const NO_DRAG = 'input,textarea,select,.holo-bar'; // chỉ ô nhập (cần con trỏ/bôi chữ) và thanh tiêu đề (tự kéo khung) cấm kéo; mọi chỗ khác trên khung đều kéo dời không gian — không có điểm chết
  addEventListener('pointerdown', (e) => {
    const t = e.target;
    if (e.pointerType === 'touch') { // cảm ứng: hai ngón = zoom (pinch) Ở MỌI NƠI, kể cả khi ngón đặt trên khung/tab
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size >= 2) { const [a, b] = [...touches.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); drag = null; return; }
    }
    const inCode = u.mode === 'space' && !!t?.closest?.('.holo .codewrap'); // vùng code của khung file: kéo = cuộn không gian (không bôi đen bằng kéo)
    const onHomeMap = u.mode === 'home' && !t?.closest?.('.hino-menu, .hn-modal, .ai-pop, .ext-search');
    const ok = t === canvas || onHomeMap || inCode || (u.mode === 'space' && t?.closest?.('.holo') && !t.closest(NO_DRAG));
    if (!ok) return;
    drag = { x: e.clientX, y: e.clientY, pan: e.button !== 0 || e.shiftKey, code: inCode }; moved = 0;
  });
  const endTouch = (e) => { touches.delete(e.pointerId); if (touches.size < 2) pinch = 0; };
  addEventListener('pointerup', endTouch); addEventListener('pointercancel', endTouch);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  // dời camera trong mặt phẳng màn hình (cuộn không gian) để tiếp cận mục tiêu mà không cần zoom
  u.panBy = (dx, dy) => {
    camera.updateMatrixWorld();
    rt0.setFromMatrixColumn(camera.matrixWorld, 0); up0.setFromMatrixColumn(camera.matrixWorld, 1);
    const k = pxScale(cam.dist);
    cam.target.addScaledVector(rt0, dx * k).addScaledVector(up0, -dy * k);
  };
  let panned = false; // vừa kéo dời không gian: nuốt cú click sau khi nhả để không bấm nhầm nút/dòng file nằm dưới tay
  addEventListener('click', (e) => { if (panned) { e.stopPropagation(); e.preventDefault(); } }, true);
  addEventListener('pointerup', () => { panned = !!drag && moved > 6 && (u.mode === 'space' || u.mode === 'home'); drag = null; if (panned) setTimeout(() => { panned = false; }, 0); });
  addEventListener('pointercancel', () => { drag = null; });
  addEventListener('blur', () => { drag = null; });
  addEventListener('contextmenu', () => { drag = null; }, true);
  addEventListener('pointermove', (e) => {
    mouse.x = e.clientX / innerWidth - 0.5; mouse.y = e.clientY / innerHeight - 0.5;
    ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    if (touches.has(e.pointerId)) { // theo dõi từng ngón; hai ngón trở lên: chỉ zoom quanh điểm giữa hai ngón
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size >= 2) {
        const [a, b] = [...touches.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
        ndc.set(((a.x + b.x) / 2 / innerWidth) * 2 - 1, -((a.y + b.y) / 2 / innerHeight) * 2 + 1);
        if (pinch > 0 && d > 0) { u.zoomBy(d / pinch); snapCam = true; } // chụm/banh bám theo ngón tay ngay
        pinch = d; drag = null;
        return;
      }
    }
    if (drag && e.pointerType !== 'touch' && e.buttons === 0) drag = null; // nhả chuột/tay ngoài tầm bắt được sự kiện: kết thúc kéo, di con trỏ không kéo bố cục
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (u.mode === 'home') {
      // kéo trên trang chủ = di chuyển (pan) toàn bộ bố cục (lõi HINO + bản đồ repo) theo tay 1:1
      const k = pxScale(cam.homeZ);
      cam.homeX -= dx * k;
      cam.homeY += dy * k;
      snapCam = true;
    } else if (u.mode === 'space') {
      // khoá mọi trục xoay (X, Y): view luôn thẳng. Kéo = cuộn/dời không gian theo con trỏ (nội dung đi theo tay)
      cam.yaw = 0; cam.pitch = 0;
      u.panBy(-dx, -dy);
      snapCam = true; // kéo bám sát ngón tay/chuột 1:1, không trễ theo hiệu ứng mượt
    }
    moved += Math.abs(dx) + Math.abs(dy);
    if (drag.code && moved > 3) { // kéo trong vùng code: bỏ vùng chọn chữ đang hình thành
      getSelection()?.removeAllRanges();
      const ta = document.activeElement;
      if (ta?.tagName === 'TEXTAREA' && ta.closest('.codewrap')) ta.setSelectionRange(ta.selectionStart, ta.selectionStart);
    }
    drag = { x: e.clientX, y: e.clientY, pan: drag.pan, code: drag.code };
  });
  u.zoomBy = (f) => { // f > 1: lại gần
    if (u.mode === 'space') {
      // phóng/thu quanh vị trí con trỏ: điểm dưới con trỏ đứng yên trên màn hình
      const d0 = cam.dist, d1 = Math.max(6, Math.min(Math.max(6000, (space?.overview || 0) * 20), d0 / f));
      if (Math.abs(ndc.x) <= 1 && Math.abs(ndc.y) <= 1) {
        camera.updateMatrixWorld();
        rt0.setFromMatrixColumn(camera.matrixWorld, 0); up0.setFromMatrixColumn(camera.matrixWorld, 1);
        const k = (d0 - d1) * fovTan();
        cam.target.addScaledVector(rt0, ndc.x * k * camera.aspect).addScaledVector(up0, ndc.y * k);
      }
      cam.dist = d1;
    } else if (u.mode === 'home') {
      // phóng/thu toàn bộ bố cục trang chủ quanh vị trí con trỏ
      const z0 = cam.homeZ, z1 = Math.max(14, Math.min(240, z0 / f));
      if (Math.abs(ndc.x) <= 1 && Math.abs(ndc.y) <= 1) {
        const k = (z0 - z1) * fovTan();
        cam.homeX += ndc.x * k * camera.aspect;
        cam.homeY += ndc.y * k;
      }
      cam.homeZ = z1;
    } else {
      cam.homeZ = Math.max(14, Math.min(240, cam.homeZ / f));
    }
  };
  // lăn chuột = zoom ở MỌI nơi, kể cả khi con trỏ đang nằm trên khung/tab (khung không được cản zoom). Muốn cuộn nội dung bên trong khung (code, danh sách, chat): giữ Shift + lăn
  const scrollable = (e) => {
    for (let n = e.target; n && n !== document.body; n = n.parentElement) {
      if (!n.closest?.('.holo')) return null;
      const cs = getComputedStyle(n);
      if (/(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 1) return n;
    }
    return null;
  };
  addEventListener('wheel', (e) => {
    if (e.target?.closest?.('.hn-modal-bg, .hn-modal')) return; // đang mở popup: để trình duyệt cuộn nội dung popup, không zoom 3D phía sau
    const onCanvas = e.target === canvas;
    const onHomeMap = u.mode === 'home' && !e.target?.closest?.('.hino-menu, .hn-modal, .ai-pop, .ext-search');
    if (u.mode !== 'space' && !onCanvas && !onHomeMap) return;
    if (u.mode === 'space' && !onCanvas && e.shiftKey) { // Shift + lăn trên khung = cuộn nội dung khung, không zoom
      const n = scrollable(e);
      if (n) { e.preventDefault(); n.scrollTop += e.deltaY || e.deltaX; return; }
    }
    e.preventDefault();
    if (u.mode === 'space' && (e.deltaX || e.altKey)) { e.altKey ? u.panBy(0, e.deltaY) : u.panBy(e.deltaX, 0); return; } // cuộn ngang / Alt+lăn = dời không gian
    ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    u.zoomBy(1 - e.deltaY * 0.001);
  }, { passive: false, capture: true });
  addEventListener('keydown', (e) => { // phím mũi tên = cuộn không gian (khi không đang gõ)
    if (u.mode !== 'space' || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable) return;
    const m = { ArrowLeft: [-60, 0], ArrowRight: [60, 0], ArrowUp: [0, -60], ArrowDown: [0, 60] }[e.key];
    if (m) { e.preventDefault(); u.panBy(...m); }
  });
  addEventListener('hc-zoom', (e) => u.zoomBy(e.detail));

  function pick() {
    ray.setFromCamera(ndc, camera);
    return ray.intersectObjects(sprites.filter((s) => s.userData.repo && s.material.opacity > 0.3), false)[0]?.object || null;
  }

  // bay tới dự án rồi mở
  u.flyTo = (sprite, done) => {
    const target = new THREE.Vector3();
    sprite.getWorldPosition(target);
    const dir = target.clone().sub(camera.position).normalize();
    flying = { from: camera.position.clone(), to: target.clone().sub(dir.multiplyScalar(6)), look: target, t0: performance.now(), done };
  };
  function pickNode() {
    if (!space) return null;
    ray.setFromCamera(ndc, camera);
    return ray.intersectObjects(space.nodes, false)[0]?.object || null;
  }
  canvas.addEventListener('click', (e) => {
    if (moved > 6) return;
    ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1); // dùng đúng toạ độ lúc bấm
    if (u.mode === 'space') { const n = pickNode(); if (n) space.onNode?.(n.userData.node); return; }
    if (u.mode !== 'home') return;
    const s = pick();
    if (s) u.flyTo(s, () => u.onPick?.(s.userData.repo, s.getWorldPosition(new THREE.Vector3())));
  });

  const spaces = [];
  u.setMode = (m) => {
    u.mode = m;
    if (m !== 'space') space = null;
    if (m === 'home') { cam.homeX = 0; cam.homeY = 0; cam.homeZ = HOME_Z; snapCam = true; }
    world.visible = m !== 'space'; // vào dự án: vũ trụ biến mất, chỉ còn không gian riêng của dự án
    spaces.forEach((s) => { s.group.visible = m === 'space' && space === s; });
    document.body.classList.toggle('u-home', m === 'home');
    document.body.classList.toggle('u-space', m === 'space');
    document.body.style.cursor = '';
  };
  u.setMode('home');

  // Không gian riêng của một dự án: tách khỏi vũ trụ, chứa cây file 3D (thư mục/file nối nhau theo cấp) và các panel code + HINO.
  // Nhiều dự án mở cùng lúc: mỗi dự án một không gian; chỉ cái đang active được hiện.
  const nodeCache = new Map();
  const nodeLabel = (title, sub, color, big) => {
    const k = [title, sub, color, big].join('|');
    let v = nodeCache.get(k);
    if (!v) nodeCache.set(k, (v = makeLabel(title, sub, color, big)));
    return v;
  };
  const EXT = { js: '#ffd23a', mjs: '#ffd23a', ts: '#3aa0ff', tsx: '#3aa0ff', jsx: '#ffd23a', json: '#2de2e6', md: '#d946ef', html: '#ff6a00', css: '#3aa0ff', py: '#3aa0ff', yml: '#ff4d6d', yaml: '#ff4d6d', c: '#2de2e6', cpp: '#2de2e6', h: '#2de2e6' };
  const nodeColor = (n) => (n.active ? '#ffffff' : n.depth === 0 ? '#9dffcf' : n.type === 'dir' ? '#ff6a00' : EXT[n.name.split('.').pop().toLowerCase()] || '#00ff66');
  function clearGraph(sp) {
    sp.nodes.forEach((n) => { sp.group.remove(n); n.material.dispose(); });
    sp.nodes = [];
    if (sp.links) { sp.group.remove(sp.links); sp.links.geometry.dispose(); sp.links.material.dispose(); lineMats.splice(lineMats.indexOf(sp.links.material), 1); sp.links = null; }
  }
  function layoutGraph(sp) {
    clearGraph(sp);
    const root = sp.tree;
    if (!root) return;
    const COLW = 13.5, X0 = -54, MAXW = 12;
    const visible = (n) => n.open && n.children?.length;
    const rows = (n) => (visible(n) ? n.children.reduce((s, ch) => s + rows(ch), 0) : 1);
    const compact = !!root.compact, K = compact ? 0.78 : 1;
    const total = rows(root), rowH = compact ? Math.max(1.7, Math.min(2.4, 40 / total)) : Math.max(2.2, Math.min(3, 40 / total));
    let row = 0;
    const place = (n, d) => {
      n.depth = d;
      if (visible(n)) { n.children.forEach((ch) => place(ch, d + 1)); n.row = (n.children[0].row + n.children[n.children.length - 1].row) / 2; } else n.row = row++;
    };
    place(root, 0);
    const midRow = (total - 1) / 2;
    const segs = [], cols = [];
    const addSeg = (p, q, col) => { segs.push(p.x, p.y, p.z, q.x, q.y, q.z); cols.push(col.r, col.g, col.b, col.r, col.g, col.b); };
    const make = (n) => {
      const big = n.type === 'dir' || n.active;
      const sub = n.type === 'dir' ? (n.depth === 0 ? `${n.count} file` : `[${n.open ? '-' : '+'}] ${n.count} file`) : '';
      const { tex, aspect } = nodeLabel(n.type === 'dir' ? n.name + '/' : n.name, sub, nodeColor(n), big);
      const h = Math.min((n.depth === 0 ? 3 : n.type === 'dir' ? 2.4 : 1.9) * K, MAXW / aspect);
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
      s.scale.set(h * aspect, h, 1);
      s.position.set(X0 + n.depth * COLW, (midRow - n.row) * rowH, -n.depth * 2.5);
      s.userData = { node: n, base: s.scale.clone(), ph: [0, 1, 2, 3].map(() => Math.random() * 6.283) };
      sp.group.add(s); sp.nodes.push(s);
      s.userData.home = s.position.clone();
      n.sprite = s;
      if (visible(n)) n.children.forEach(make);
    };
    make(root);
    const link = (n) => {
      if (!visible(n)) return;
      const p = n.sprite.position, pw = n.sprite.scale.x / 2;
      for (const ch of n.children) {
        const q = ch.sprite.position, qw = ch.sprite.scale.x / 2, col = new THREE.Color(nodeColor(ch));
        const x1 = p.x + pw, x2 = q.x - qw, mx = (x1 + x2) / 2; // đường kiểu mạch điện: ngang - dọc - ngang
        const A = new THREE.Vector3(x1, p.y, p.z), B = new THREE.Vector3(mx, p.y, p.z), C = new THREE.Vector3(mx, q.y, p.z), D = new THREE.Vector3(x2, q.y, q.z);
        addSeg(A, B, col); if (Math.abs(p.y - q.y) > 0.01) addSeg(B, C, col); addSeg(C, D, col);
        link(ch);
      }
    };
    link(root);
    if (segs.length) {
      const geo = new LineSegmentsGeometry(); geo.setPositions(segs); geo.setColors(cols);
      const mat = new LineMaterial({ linewidth: 1.6, vertexColors: true, transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending });
      mat.resolution.set(innerWidth, innerHeight); lineMats.push(mat);
      sp.links = new LineSegments2(geo, mat); sp.links.frustumCulled = false;
      sp.group.add(sp.links);
    }
    if (!sp.fitted) { // lần đầu có cây: chỉnh khung nhìn cho vừa cả cây lẫn panel
      sp.fitted = true;
      sp.fit = [sp.fit[0], Math.max(sp.fit[1], total * rowH + 8)];
      sp.overview = Math.max(sp.fit[0] / (2 * fovTan() * camera.aspect), sp.fit[1] / (2 * fovTan())) * 1.08;
      if (space === sp) cam.dist = sp.overview;
    }
  }
  function activate(sp) {
    space = sp;
    cam.yaw = 0; cam.pitch = 0; cam.target.copy(sp.center);
    cam.dist = Math.max(sp.fit[0] / (2 * fovTan() * camera.aspect), sp.fit[1] / (2 * fovTan())) * 1.08;
    sp.overview = cam.dist;
    snapCam = true; // không bay từ vũ trụ sang: vào thẳng không gian riêng
    u.setMode('space');
  }
  u.openSpace = (fit = [118, 40], center = [-4, 0, 0]) => {
    const group = new THREE.Group();
    scene.add(group);
    const sp = { group, fit, center: new THREE.Vector3(...center), panels: [], overview: 0, nodes: [], links: null, tree: null, onNode: null, fitted: false };
    spaces.push(sp);
    activate(sp);
    return {
      addPanel: (el, o) => { const p = u.addPanel(el, { ...o, parent: group }); sp.panels.push(p); return p; },
      removePanel: (p) => { u.removePanel(p); sp.panels.splice(sp.panels.indexOf(p), 1); },
      refit: (f, c) => { sp.fit = f; if (c) { sp.center.set(...c); if (space === sp) cam.target.copy(sp.center); } sp.overview = Math.max(f[0] / (2 * fovTan() * camera.aspect), f[1] / (2 * fovTan())) * 1.08; sp.fitted = false; if (space === sp) cam.dist = sp.overview; },
      setTree: (root, onNode, refit) => { sp.tree = root; sp.onNode = onNode; if (refit) sp.fitted = false; layoutGraph(sp); },
      activate: () => activate(sp),
      deactivate: () => { if (space === sp) u.setMode('home'); },
      isActive: () => space === sp,
      close: () => {
        clearGraph(sp);
        sp.panels.forEach((p) => u.removePanel(p));
        scene.remove(group);
        spaces.splice(spaces.indexOf(sp), 1);
        if (space === sp) u.setMode('home');
      },
    };
  };
  // bay tới trước một panel ở độ nét 1:1 (null = quay về toàn cảnh)
  u.focusPanel = (p) => {
    if (!space) return;
    if (!p) { cam.target.copy(space.center); cam.yaw = 0; cam.dist = space.overview; return; }
    cam.target.copy(p.position);
    cam.yaw = p.rotation.y;
    cam.pitch = 0;
    cam.dist = (p.scale.x * innerHeight) / (2 * fovTan());
  };

  const resize = () => {
    renderer?.setSize(innerWidth, innerHeight, false);
    css.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    lineMats.forEach((m) => m.resolution.set(innerWidth, innerHeight));
    panels.forEach((o) => { if (o.userData.dist) o.scale.setScalar(pxScale(o.userData.dist)); });
    if (lastRepos.length && Math.abs(widthFactor() - lastXs) > 0.15) u.setRepos(lastRepos, true);
  };
  addEventListener('resize', resize);
  resize();

  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  (function loop() {
    const tNow = performance.now() / 1000;
    updateCore(tNow); updateTethers(tNow);
    if (!still && !drag && u.mode !== 'space') world.rotation.y += 0.0004;

    if (flying) {
      const k = Math.min(1, (performance.now() - flying.t0) / 700);
      camera.position.lerpVectors(flying.from, flying.to, 1 - (1 - k) ** 3);
      look.copy(flying.look);
      if (k >= 1) { const d = flying.done; flying = null; d?.(); }
    } else if (u.mode === 'space' && space) {
      cam.pitch = 0; // khoá ngẩng/cúi: chỉ cho xoay trái/phải
      cam.syaw = snapCam || cam.syaw === undefined ? cam.yaw : cam.syaw + (cam.yaw - cam.syaw) * 0.12; // góc xoay mượt: camera đi theo cung tròn, không cắt ngang qua các khung
      const c = Math.cos(cam.pitch);
      tmp.copy(cam.target).add(space.group.position);
      if (snapCam) look.copy(tmp); else look.lerp(tmp, 0.1);
      tmp.add(new THREE.Vector3(Math.sin(cam.syaw) * c, Math.sin(cam.pitch), Math.cos(cam.syaw) * c).multiplyScalar(cam.dist));
      if (snapCam) { camera.position.copy(tmp); snapCam = false; } else camera.position.lerp(tmp, 0.1);
    } else if (u.mode === 'home') {
      tmp.set(cam.homeX, cam.homeY, cam.homeZ);
      if (snapCam) { camera.position.copy(tmp); snapCam = false; } else camera.position.lerp(tmp, 0.14);
      look.set(camera.position.x, camera.position.y, 0); // luôn nhìn thẳng vuông góc mặt phẳng bố cục để khớp 1:1 với bản đồ 2D
      const cz = Math.max(1, camera.position.z);
      const z = HOME_Z / cz;
      const pxPerUnit = innerHeight / (2 * cz * fovTan());
      u.onHomeZoom?.(z, -camera.position.x * pxPerUnit, camera.position.y * pxPerUnit);
    } else {
      tmp.set(0, 0, cam.homeZ); // không parallax theo chuột: di chuột không làm bố cục chuyển động
      camera.position.lerp(tmp, 0.14);
      look.lerp(tmp.set(0, 0, 0), 0.08);
    }
    camera.lookAt(look);
    panels.forEach((o) => {
      if (o.userData.billboard) o.quaternion.copy(camera.quaternion);
      if (o.userData.top >= 0 || o.userData.bottom >= 0) { // thanh HUD dính màn hình: luôn ở mép trên, cỡ cố định dù camera zoom/xoay
        const d = o.userData.dist, ps = pxScale(d);
        const fwd = tmp.set(0, 0, -1).applyQuaternion(camera.quaternion);
        o.position.copy(camera.position).addScaledVector(fwd, d);
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
        const h = (o.element.offsetHeight || 40) / 2;
        o.position.addScaledVector(up, (o.userData.top >= 0 ? innerHeight / 2 - o.userData.top - h : -innerHeight / 2 + o.userData.bottom + h) * ps);
        o.scale.setScalar(ps);
      }
    });

    if (u.mode === 'home') {
      const h = pick();
      if (h !== hovered) {
        if (hovered) hovered.scale.copy(hovered.userData.base);
        hovered = h;
        document.body.style.cursor = h ? 'pointer' : '';
      }
      if (hovered) hovered.scale.copy(hovered.userData.base).multiplyScalar(1.2);
    }
    if (!still) { // mọi thứ trôi nổi ngẫu nhiên liên tục (biên độ nhỏ để dây nối vẫn khớp nhãn)
      const drift = (s, a, az) => {
        const h = s.userData.home, p = s.userData.ph;
        if (!h) return;
        s.position.set(h.x + (Math.sin(tNow * 0.43 + p[0]) + Math.sin(tNow * 0.19 + p[1]) * 0.6) * a, h.y + (Math.cos(tNow * 0.37 + p[2]) + Math.sin(tNow * 0.23 + p[3]) * 0.6) * a, h.z + Math.sin(tNow * 0.29 + p[1]) * az);
      };
      if (u.mode === 'space') space?.nodes.forEach((s) => drift(s, 0.6, 1));
      else sprites.forEach((s) => drift(s, 1.1, 1.4));
    }
    if (u.mode === 'space') { // rê chuột lên node: phóng nhẹ + con trỏ bấm được
      const h = pickNode();
      if (h !== hoveredNode) {
        if (hoveredNode) hoveredNode.scale.copy(hoveredNode.userData.base);
        hoveredNode = h;
        document.body.style.cursor = h ? 'pointer' : '';
      }
      if (hoveredNode) hoveredNode.scale.copy(hoveredNode.userData.base).multiplyScalar(1.15);
    } else hoveredNode = null;
    sprites.forEach((s) => { s.material.opacity += (s.userData.target - s.material.opacity) * 0.12; });
    if (renderer && !contextLost) renderer.render(scene, camera);
    css.render(scene, camera);
    requestAnimationFrame(loop);
  })();

  u.positionOf = (fullName) => { const sp = sprites.find((x) => x.userData.repo?.full_name.toLowerCase() === fullName.toLowerCase()); return sp ? sp.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(0, 0, -30); };
  u.sprites = sprites;
  return u;
}
