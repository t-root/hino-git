// Nhập chữ bằng mã 6-bit (ngón cái chạm ngón khác) — port từ hand_control/handcontrol/textinput/*
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], (a[2] || 0) - (b[2] || 0));

// ---------- Bảng mã 6-bit: 0-25 a-z | 26-51 A-Z | 52-61 0-9 | 62 VI | 63 EN ----------
export function decode(code) {
  if (code < 26) return ['char', String.fromCharCode(97 + code)];
  if (code < 52) return ['char', String.fromCharCode(65 + code - 26)];
  if (code < 62) return ['char', String(code - 52)];
  return ['lang', code === 62 ? 'vi' : 'en'];
}

// ---------- Telex tiếng Việt ----------
const VOWELS = 'aeiouy';
const TONES = { s: '́', f: '̀', r: '̉', x: '̃', j: '̣' };
const MARKS = { '^': '̂', '(': '̆', '+': '̛' };
const MODIFIED = ['^', '(', '+'];

const isVowel = (chars, i) => {
  const b = chars[i][0];
  if (!VOWELS.includes(b)) return false;
  if (b === 'u' && i > 0 && chars[i - 1][0] === 'q') return false;
  if (b === 'i' && i > 0 && chars[i - 1][0] === 'g' && chars.slice(i + 1).some((c) => VOWELS.includes(c[0]))) return false;
  return true;
};
const hasVowel = (chars) => chars.some((_, i) => isVowel(chars, i));

function tonePos(chars) {
  const idx = chars.map((_, i) => i).filter((i) => isVowel(chars, i));
  if (!idx.length) return null;
  const run = [idx[0]];
  for (const i of idx.slice(1)) { if (i === run[run.length - 1] + 1) run.push(i); else break; }
  const marked = run.filter((i) => MODIFIED.includes(chars[i][1]));
  if (marked.length) return marked[marked.length - 1];
  if (run.length === 1) return run[0];
  if (run.length === 2) {
    if (run[1] < chars.length - 1) return run[1];
    return ['oa', 'oe', 'uy'].includes(chars[run[0]][0] + chars[run[1]][0]) ? run[1] : run[0];
  }
  return run[1];
}

function render(chars, tone) {
  const pos = tone ? tonePos(chars) : null;
  return chars.map(([b, m, up], i) => {
    let s;
    if (b === 'd' && m === '-') s = 'đ';
    else { s = b + (MARKS[m] || ''); if (i === pos) s += tone; s = s.normalize('NFC'); }
    return up ? s.toUpperCase() : s;
  }).join('');
}

export function compose(raw) {
  const chars = [];
  let tone = null;
  for (const ch of raw) {
    const k = ch.toLowerCase(), up = ch !== k;
    const last = chars[chars.length - 1];
    if (TONES[k] && hasVowel(chars)) {
      if (tone === TONES[k]) { tone = null; chars.push([k, '', up]); } else tone = TONES[k];
      continue;
    }
    if ('aeo'.includes(k) && last && last[0] === k) {
      if (last[1] === '') { last[1] = '^'; continue; }
      if (last[1] === '^') { last[1] = ''; chars.push([k, '', up]); continue; }
    }
    if (k === 'd' && last && last[0] === 'd') {
      if (last[1] === '') { last[1] = '-'; continue; }
      if (last[1] === '-') { last[1] = ''; chars.push([k, '', up]); continue; }
    }
    if (k === 'w' && last) {
      const [b, m] = last;
      if (b === 'a' && m === '') { last[1] = '('; continue; }
      if ((b === 'o' || b === 'u') && m === '') {
        last[1] = '+';
        if (b === 'o' && chars.length >= 2 && chars[chars.length - 2][0] === 'u' && chars[chars.length - 2][1] === '' && !(chars.length >= 3 && chars[chars.length - 3][0] === 'q')) chars[chars.length - 2][1] = '+';
        continue;
      }
      if ((m === '(' || m === '+') && 'aou'.includes(b)) { last[1] = ''; chars.push([k, '', up]); continue; }
    }
    chars.push([k, '', up]);
  }
  return render(chars, tone);
}

// ---------- Bộ đệm văn bản ----------
const PROCESSORS = { en: (r) => r, vi: compose };
export class TextBuffer {
  constructor(lang = 'en') { this.committed = ''; this.raw = ''; this.lang = lang; }
  get composing() { return PROCESSORS[this.lang](this.raw); }
  get text() { return this.committed + this.composing; }
  inputChar(c) { if (this.lang === 'en') this.committed += c; else this.raw += c; }
  commit() { this.committed += this.composing; this.raw = ''; }
  space() { this.commit(); this.committed += ' '; }
  setLang(l) { if (PROCESSORS[l] && l !== this.lang) { this.commit(); this.lang = l; } }
  backspace() { if (this.raw) this.raw = this.raw.slice(0, -1); else this.committed = this.committed.slice(0, -1); }
  clear() { this.committed = this.raw = ''; }
}

// ---------- Nhận diện chạm ngón ----------
// Ngưỡng riêng cho từng ngón (hiệu chỉnh theo dữ liệu đo thực tế):
// - Ngón giữa nằm sát ngón cái nên siết chặt hơn (tránh ra '1' nhầm khi lướt tay).
// - Ngón áp út & út xa ngón cái hơn và dễ bị che một phần nên mở rộng hơn để chạm '0' / 'DEL' nhạy đều.
const FINGERS = { middle: 12, ring: 16, pinky: 20 };
const ACTIONS = { middle: 'bit1', ring: 'bit0', pinky: 'del' };
const TH = {
  middle: { on: 0.26, off: 0.36, deep: 0.21 },
  ring:   { on: 0.44, off: 0.54, deep: 0.36 },
  pinky:  { on: 0.42, off: 0.52, deep: 0.34 },
};
const TC = { frames: 2, holdOk: 0.7, idxDeep: 0.25 };

export class TouchRecognizer {
  constructor() { this.reset(); }
  reset() {
    this.touch = { middle: false, ring: false, pinky: false };
    this.bestFinger = null;
    this.bestMin = Infinity;
    this.bestFrames = 0;
    this.pinkyHoldT0 = 0;
    this.firedHold = false;
  }
  update(rawHands, now, immediateDel = false) {
    if (!rawHands.length) {
      const out = this.flushRelease();
      this.reset();
      return out;
    }
    const lm = rawHands[0];
    const size = Math.max(dist3(lm[0], lm[9]), 1e-6);
    const rIndex = dist3(lm[4], lm[8]) / size;
    const ratio = {};
    for (const [f, id] of Object.entries(FINGERS)) ratio[f] = dist3(lm[4], lm[id]) / size;
    this.dbg = ratio; // số liệu để hiển thị gỡ lỗi

    for (const f of Object.keys(FINGERS)) {
      const lim = this.touch[f] ? TH[f].off : TH[f].on;
      this.touch[f] = ratio[f] < lim;
    }
    // So sánh theo tỷ lệ chuẩn hoá (ratio / on) để ngón giữa và ngón áp út công bằng nhau
    const touching = Object.keys(FINGERS)
      .filter((f) => this.touch[f])
      .sort((a, b) => (ratio[a] / TH[a].on) - (ratio[b] / TH[b].on));

    if (!touching.length) {
      const out = this.flushRelease();
      this.bestFinger = null;
      this.bestMin = Infinity;
      this.bestFrames = 0;
      this.pinkyHoldT0 = 0;
      this.firedHold = false;
      return out;
    }

    const f = touching[0];
    // Đang chụm rõ vào ngón trỏ (click chuột): không nhận nhầm sang gõ phím
    if (rIndex < TC.idxDeep && rIndex * 1.4 < ratio[f]) return [];

    // Cập nhật ngón đích: nếu ngón cái lướt qua giữa rồi chạm vào áp út/út thì ghi đè sang áp út/út
    const isFurtherFinger = (this.bestFinger === 'middle' && (f === 'ring' || f === 'pinky'))
      || (this.bestFinger === 'ring' && f === 'pinky');
    const score = ratio[f] / TH[f].on;
    const bestScore = this.bestFinger ? (this.bestMin / TH[this.bestFinger].on) : Infinity;
    if (!this.bestFinger || score < bestScore || isFurtherFinger) {
      if (this.bestFinger !== f) {
        this.bestFinger = f;
        this.bestFrames = 1;
        this.bestMin = ratio[f];
        this.pinkyHoldT0 = f === 'pinky' ? now : 0;
      } else {
        this.bestMin = Math.min(this.bestMin, ratio[f]);
        this.bestFrames++;
      }
    } else if (this.bestFinger === f) {
      this.bestFrames++;
    }

    // Giữ ngón út đủ lâu (khi chưa có bit nào đang nhập) => Space (OK)
    if (!this.firedHold && !immediateDel && f === 'pinky' && this.bestFinger === 'pinky') {
      if (!this.pinkyHoldT0) this.pinkyHoldT0 = now;
      if (now - this.pinkyHoldT0 >= TC.holdOk) {
        this.firedHold = true;
        return ['ok'];
      }
    } else if (f !== 'pinky') {
      this.pinkyHoldT0 = 0;
    }

    return [];
  }
  flushRelease() {
    if (this.firedHold || !this.bestFinger) return [];
    if (this.bestFrames >= TC.frames || this.bestMin < TH[this.bestFinger].deep) {
      return [ACTIONS[this.bestFinger]];
    }
    return [];
  }
}

// ---------- Phiên nhập ----------
export class TextInputSession {
  constructor() { this.recognizer = new TouchRecognizer(); this.bits = []; this.buffer = new TextBuffer(); this.last = '-'; }
  get bitsText() { return this.bits.join('').padEnd(6, '_'); }
  update(hands, now) {
    const acts = this.recognizer.update(hands, now, this.bits.length > 0);
    acts.forEach((a) => this.apply(a));
    if (import.meta.env?.DEV && acts.length) fetch('/__tl', { method: 'POST', body: JSON.stringify([{ t: +now.toFixed(3), act: acts, bits: this.bits.join('') }]) }).catch(() => {}); // TẠM
    return acts;
  }
  apply(a) {
    if (a === 'bit1' || a === 'bit0') {
      this.bits.push(a === 'bit1' ? 1 : 0);
      if (this.bits.length === 6) {
        const code = this.bits.reduce((s, b) => (s << 1) | b, 0);
        this.bits = [];
        const [kind, v] = decode(code);
        if (kind === 'char') { this.buffer.inputChar(v); this.last = v; } else { this.buffer.setLang(v); this.last = v.toUpperCase(); }
      }
    } else if (a === 'ok') {
      if (!this.bits.length) { this.buffer.space(); this.last = 'OK'; }
    } else if (a === 'del') {
      if (this.bits.length) this.bits.pop(); else { this.buffer.backspace(); this.last = 'DEL'; }
    }
  }
  newContext() { this.bits = []; this.buffer.commit(); this.buffer.clear(); }
  clear() { this.bits = []; this.buffer.clear(); this.last = 'CLEAR'; }
}
