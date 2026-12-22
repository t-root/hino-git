// Con trỏ gõ chữ tự vẽ (vạch mảnh, màu chủ đề) cho ô nhập trong các khung .holo.
// Con trỏ gốc của trình duyệt bị ẩn (caret-color: transparent) vì trên một số máy nó hiện thành khối rất to khi khung bị biến đổi 3D.
// Vẽ trong toạ độ cục bộ của khung (cùng phần tử cha với ô nhập) nên tự theo phép biến đổi CSS3D.
const COPY = ['boxSizing', 'width', 'height', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'fontKerning', 'textRendering', 'letterSpacing', 'textTransform', 'wordSpacing', 'textIndent', 'lineHeight',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderStyle', 'tabSize'];
const FONT_COPY = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'fontKerning', 'textRendering', 'letterSpacing', 'wordSpacing', 'textTransform'];
const TEXT_TYPES = /^(text|search|url|email|tel|password|number|)$/;
let caret, mirror, probe, spanProbe, target = null;

function ensure() {
  if (caret) return;
  caret = document.createElement('i');
  caret.className = 'x-caret';
  mirror = document.createElement('div');
  Object.assign(mirror.style, { position: 'absolute', visibility: 'hidden', left: '-9999px', top: '0', overflow: 'hidden' });
  document.body.appendChild(mirror);
}

const isField = (el) => el && ((el.tagName === 'TEXTAREA') || (el.tagName === 'INPUT' && TEXT_TYPES.test(el.type))) && el.closest('.holo');

function place() {
  const el = target;
  if (!el || !el.isConnected || document.activeElement !== el || el.selectionStart !== el.selectionEnd) { caret?.remove(); return; }
  ensure();
  const cs = getComputedStyle(el), multi = el.tagName === 'TEXTAREA';
  const host = el.parentElement;
  if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
  const raw = el.value.slice(0, el.selectionStart);
  const pw = el.type === 'password';
  const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.3;
  // Trên Chromium (Chrome/Edge), input.clientLeft đã cộng sẵn paddingLeft (border + padding),
  // khác với textarea/div (chỉ gồm border). Dùng trực tiếp borderLeftWidth/borderTopWidth để khớp mọi trình duyệt.
  const bl = parseFloat(cs.borderLeftWidth) || 0;
  const bt = parseFloat(cs.borderTopWidth) || 0;
  const bb = parseFloat(cs.borderBottomWidth) || 0;
  let x, y;
  if (!multi) {
    const measure = (str) => {
      if (!str) return 0;
      if (pw) {
        if (!probe) {
          probe = document.createElement('input');
          probe.type = 'password';
          probe.tabIndex = -1; probe.setAttribute('aria-hidden', 'true');
          Object.assign(probe.style, { position: 'absolute', visibility: 'hidden', left: '-9999px', top: '0', width: '0px', padding: '0', border: '0', boxSizing: 'content-box' });
          document.body.appendChild(probe);
        }
        FONT_COPY.forEach((k) => { probe.style[k] = cs[k]; });
        probe.value = '';
        const baseW = probe.scrollWidth;
        probe.value = str;
        return Math.max(0, probe.scrollWidth - baseW);
      }
      if (!spanProbe) {
        spanProbe = document.createElement('span');
        spanProbe.setAttribute('aria-hidden', 'true');
        Object.assign(spanProbe.style, { position: 'absolute', visibility: 'hidden', left: '-9999px', top: '0', whiteSpace: 'pre', padding: '0', border: '0' });
        document.body.appendChild(spanProbe);
      }
      FONT_COPY.forEach((k) => { spanProbe.style[k] = cs[k]; });
      spanProbe.textContent = str;
      return spanProbe.getBoundingClientRect().width;
    };
    const pl = parseFloat(cs.paddingLeft) || 0;
    const pr = parseFloat(cs.paddingRight) || 0;
    const textW = measure(raw);
    let alignOff = 0;
    if (cs.textAlign === 'center' || cs.textAlign === 'right' || cs.textAlign === 'end') {
      const fullW = raw === el.value ? textW : measure(el.value);
      const contentW = Math.max(0, el.clientWidth - pl - pr);
      if (cs.textAlign === 'center') alignOff = Math.max(0, (contentW - fullW) / 2);
      else alignOff = Math.max(0, contentW - fullW);
    }
    const innerH = Math.max(0, el.offsetHeight - bt - bb);
    x = el.offsetLeft + bl + pl + alignOff + textW - el.scrollLeft;
    y = el.offsetTop + bt + Math.max(0, (innerH - lh) / 2);
  } else {
    COPY.forEach((k) => { mirror.style[k] = cs[k]; });
    mirror.style.whiteSpace = multi && cs.whiteSpace !== 'pre' ? 'pre-wrap' : 'pre';
    mirror.style.overflowWrap = multi ? 'break-word' : 'normal';
    mirror.textContent = raw;
    const mark = document.createElement('span');
    mark.textContent = '\u200b';
    mirror.appendChild(mark);
    x = el.offsetLeft + bl + mark.offsetLeft - el.scrollLeft;
    y = el.offsetTop + bt + mark.offsetTop - el.scrollTop;
    if (!multi) {
      const innerH = Math.max(0, el.offsetHeight - bt - bb);
      y += Math.max(0, (innerH - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0) - lh) / 2);
    }
  }
  if (caret.parentElement !== host) host.appendChild(caret);
  Object.assign(caret.style, { left: `${x}px`, top: `${y}px`, height: `${lh}px` });
  // luôn hiện đặc ngay sau mỗi lần gõ/di chuyển, rồi mới nhấp nháy tiếp
  caret.style.animation = 'none'; void caret.offsetWidth; caret.style.animation = '';
}

let raf = 0;
const queue = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(place); };

export function initCaret() {
  addEventListener('focusin', (e) => { target = isField(e.target) ? e.target : null; if (target) queue(); else caret?.remove(); });
  addEventListener('focusout', () => { target = null; caret?.remove(); });
  ['input', 'keydown', 'keyup', 'pointerup', 'mouseup', 'scroll', 'compositionupdate'].forEach((t) => addEventListener(t, () => target && queue(), true));
  document.addEventListener('selectionchange', () => target && queue());
  document.fonts?.ready?.then(() => target && queue());
}
