// Kiểm thử port cử chỉ (không cần camera): node scripts/test-hand.mjs
import assert from 'node:assert/strict';
import { GestureEngine } from '../src/hand/engine.js';
import { TextInputSession, compose } from '../src/hand/text.js';

// Bàn tay giả: cổ tay (0.5,0.8), cỡ bàn tay (cổ tay -> khớp giữa) = 0.2; các ngón duỗi thẳng lên
function hand({ pinch = false } = {}) {
  const lm = Array.from({ length: 21 }, () => [0.5, 0.6]);
  lm[0] = [0.5, 0.8]; lm[9] = [0.5, 0.6];
  [5, 13, 17].forEach((i, k) => (lm[i] = [0.45 + k * 0.05, 0.6]));
  lm[4] = pinch ? [0.5, 0.45] : [0.3, 0.55];
  lm[8] = [0.5, 0.43]; lm[12] = [0.55, 0.4]; lm[16] = [0.6, 0.45]; lm[20] = [0.65, 0.5];
  return lm;
}

// click = chụm đủ số khung rồi thả
let e = new GestureEngine(), t = 0, kinds = [];
for (let i = 0; i < 10; i++) kinds.push(...e.update([hand()], (t += 0.033)).map((x) => x.kind));
for (let i = 0; i < 8; i++) kinds.push(...e.update([hand({ pinch: true })], (t += 0.033)).map((x) => x.kind));
for (let i = 0; i < 4; i++) kinds.push(...e.update([hand()], (t += 0.033)).map((x) => x.kind));
assert.ok(kinds.includes('click'), `cần click, nhận: ${[...new Set(kinds)]}`);
assert.ok(!kinds.includes('down'), 'chụm nhanh không được kéo thả');

// chụm giữ lâu => kéo thả (down rồi up)
e = new GestureEngine(); t = 0; kinds = [];
for (let i = 0; i < 10; i++) kinds.push(...e.update([hand()], (t += 0.033)).map((x) => x.kind));
for (let i = 0; i < 60; i++) kinds.push(...e.update([hand({ pinch: true })], (t += 0.033)).map((x) => x.kind));
for (let i = 0; i < 4; i++) kinds.push(...e.update([hand()], (t += 0.033)).map((x) => x.kind));
assert.ok(kinds.includes('down') && kinds.includes('up'), 'cần down + up');

// hai tay cùng chụm, tách ra xa => zoom > 1
e = new GestureEngine(); t = 0; let zoom = 1;
const shift = (lm, dx) => lm.map(([x, y]) => [x + dx, y]);
for (let i = 0; i < 30; i++) {
  const d = 0.1 + i * 0.01;
  for (const ev of e.update([shift(hand({ pinch: true }), -d), shift(hand({ pinch: true }), d)], (t += 0.033))) if (ev.kind === 'zoom') zoom *= ev.value;
}
assert.ok(zoom > 1.2, `zoom phải phóng to, nhận ${zoom}`);

// Telex
assert.equal(compose('tieengs'), 'tiếng');
assert.equal(compose('Vieetj'), 'Việt');
assert.equal(compose('dduwowngf'), 'đường');
assert.equal(compose('hello'), 'hello');

// 6-bit: 'b' = 000001 (giữa = 1, áp út = 0)
const s = new TextInputSession();
['bit0', 'bit0', 'bit0', 'bit0', 'bit0', 'bit1'].forEach((a) => s.apply(a));
assert.equal(s.buffer.text, 'b');
s.apply('ok'); assert.equal(s.buffer.text, 'b ');
s.apply('del'); assert.equal(s.buffer.text, 'b');
// chạm ngón cái vào giữa / út (khi không nhập): không được phát click, drag, scroll hay right_click
for (const [label, mut] of [
  ['giữa', (lm) => { lm[11] = [0.52, 0.47]; lm[4] = [0.52, 0.47]; lm[8] = [0.5, 0.43]; }],
  ['út (trỏ/giữa/áp út duỗi)', (lm) => { lm[18] = [0.62, 0.64]; lm[20] = [0.64, 0.7]; lm[4] = [0.61, 0.64]; }],
]) {
  e = new GestureEngine(); t = 0; kinds = [];
  for (let i = 0; i < 6; i++) kinds.push(...e.update([hand()], (t += 0.033)).map((x) => x.kind));
  for (let i = 0; i < 15; i++) {
    const lm = hand(); mut(lm);
    kinds.push(...e.update([lm], (t += 0.033)).map((x) => x.kind));
  }
  for (let i = 0; i < 6; i++) kinds.push(...e.update([hand()], (t += 0.033)).map((x) => x.kind));
  const bad = kinds.filter((k) => k !== 'move');
  assert.equal(bad.length, 0, `chạm ${label} không được phát sự kiện, nhận: ${[...new Set(bad)]}`);
}

// giơ 2 ngón (trỏ + giữa duỗi, áp út + út cụp, cái tì lên áp út) rồi lệch tay xuống -> phải phát scroll và giữ con trỏ đứng im
{
  e = new GestureEngine(); t = 0;
  const vHand = (dy = 0) => {
    const lm = hand();
    lm[8] = [0.48, 0.42 + dy]; lm[12] = [0.54, 0.40 + dy]; // trỏ + giữa duỗi thẳng
    lm[16] = [0.56, 0.68 + dy]; lm[20] = [0.60, 0.70 + dy]; // áp út + út cụp
    lm[4] = [0.55, 0.66 + dy]; // ngón cái tì lên ngón áp út đang cụp
    return lm;
  };
  for (let i = 0; i < 6; i++) e.update([hand()], (t += 0.033));
  for (let i = 0; i < 6; i++) e.update([vHand(0)], (t += 0.033));
  assert.equal(e.state, 'vscroll', `phải vào chế độ vscroll, nhận: ${e.state}`);
  const evs = e.update([vHand(0.12)], (t += 0.033));
  assert.ok(evs.some((x) => x.kind === 'scroll' && x.y < 0), `lệch tay xuống phải cuộn xuống, nhận: ${JSON.stringify(evs)}`);
  assert.ok(!evs.some((x) => x.kind === 'move'), 'khi đang cuộn 2 ngón con trỏ phải đứng im');
}

// chạm nhanh ngón cái vào giữa (bit1), áp út (bit0), út (del) phải nhạy như ngón trỏ (1-2 khung)
const s2 = new TextInputSession();
let t2 = 0;
const tap = (tipId) => {
  const open = hand();
  s2.update([open], (t2 += 0.07));
  const hit = hand(); hit[4] = [hit[tipId][0], hit[tipId][1] + 0.02]; // ratio = 0.10
  s2.update([hit], (t2 += 0.07));
  s2.update([open], (t2 += 0.07));
};
tap(12); // bit1
tap(16); // bit0
assert.equal(s2.bits.join(''), '10', `phải nhận nhanh bit1 + bit0, nhận: ${s2.bits.join('')}`);
tap(20); // del
assert.equal(s2.bits.join(''), '1', `phải nhận nhanh del bằng ngón út, nhận: ${s2.bits.join('')}`);

// lướt ngón cái qua ngón trỏ để chạm ngón giữa rồi nhả lướt ngược lại: KHÔNG được phát click giả
e = new GestureEngine(); t = 0; kinds = [];
for (let i = 0; i < 4; i++) kinds.push(...e.update([hand()], (t += 0.033)).map((x) => x.kind));
for (let i = 0; i < 2; i++) kinds.push(...e.update([hand({ pinch: true })], (t += 0.033)).map((x) => x.kind)); // thoáng qua trỏ -> pending
for (let i = 0; i < 4; i++) { const lm = hand(); lm[4] = [0.55, 0.41]; kinds.push(...e.update([lm], (t += 0.033)).map((x) => x.kind)); } // chạm giữa
for (let i = 0; i < 2; i++) kinds.push(...e.update([hand({ pinch: true })], (t += 0.033)).map((x) => x.kind)); // lướt ngược qua trỏ khi nhả
for (let i = 0; i < 4; i++) kinds.push(...e.update([hand()], (t += 0.033)).map((x) => x.kind));
assert.ok(!kinds.includes('click'), `lướt qua trỏ để chạm giữa không được click, nhận: ${[...new Set(kinds)]}`);

// 2 tay cùng xuất hiện và MediaPipe đảo thứ tự mảng mỗi khung hình: con trỏ chính KHÔNG được nhảy qua lại giữa 2 tay
{
  e = new GestureEngine(); t = 0;
  const left = shift(hand(), -0.25);
  const right = shift(hand(), 0.25);
  // 1 tay ban đầu -> tay trái là tay chính, sau đó tay phải xuất hiện
  for (let i = 0; i < 6; i++) e.update([left], (t += 0.033));
  for (let i = 0; i < 10; i++) e.update([left, right], (t += 0.033));
  const basePos = [...e.lastPos];
  // đảo thứ tự mảng [left, right] <-> [right, left] liên tục: con trỏ chính KHÔNG được nhảy sang tay phải
  for (let i = 0; i < 20; i++) {
    const pair = i % 2 === 0 ? [right, left] : [left, right];
    e.update(pair, (t += 0.033));
    const jump = Math.hypot(e.lastPos[0] - basePos[0], e.lastPos[1] - basePos[1]);
    assert.ok(jump < 0.03, `con trỏ không được nhảy khi đảo thứ tự 2 tay (lệch=${jump.toFixed(3)})`);
  }
}

// lướt ngón cái qua ngón giữa (12) để chạm ngón áp út (16) rồi nhả: phải ra bit0 ('0'), KHÔNG được ra bit1 ('1')
{
  const s3 = new TextInputSession();
  let t3 = 0;
  const open = hand();
  const passMid = hand(); passMid[4] = [passMid[12][0], passMid[12][1] + 0.04]; // lướt qua giữa (ratio=0.20)
  const hitRing = hand(); hitRing[4] = [hitRing[16][0], hitRing[16][1] + 0.02]; // chạm áp út (ratio=0.10)
  s3.update([open], (t3 += 0.05));
  s3.update([passMid], (t3 += 0.05));
  s3.update([passMid], (t3 += 0.05));
  s3.update([hitRing], (t3 += 0.05));
  s3.update([hitRing], (t3 += 0.05));
  s3.update([passMid], (t3 += 0.05)); // lướt ngược qua giữa khi nhả
  s3.update([open], (t3 += 0.05));
  assert.equal(s3.bits.join(''), '0', `chạm áp út lướt qua giữa phải ra '0', nhận: ${s3.bits.join('')}`);
}

console.log('OK: tất cả kiểm thử cử chỉ đạt');
