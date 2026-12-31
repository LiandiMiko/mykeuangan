// K4 (audit v3.30–3.42): buang komentar dari index.html hasil build.
// Komentar HTML dan komentar CSS di <style> ikut terunduh pada
// first-load tanpa guna bagi pengguna. Aturan:
// - Isi <script>, <textarea>, <pre> disalin apa adanya.
// - Di dalam <style>, komentar CSS dibuang; string CSS ("…", '…')
//   dilewati utuh supaya "/*" di dalam string tidak terpotong.
// - Di luar itu, komentar HTML dibuang.
// - Dipertahankan: komentar kondisional (<!--[if …]>, <![endif]-->),
//   komentar legal (<!--! …>, /*! … */, atau memuat @license/@preserve).
// Komentar yang menempati satu baris penuh dibuang beserta barisnya.

const RAW_TEXT = new Set(['script', 'textarea', 'pre']);
const LEGAL_RE = /@license|@preserve/i;

function keepHtmlComment(body) {
  return /^\[if\b/i.test(body) || /^<!\[endif\]/i.test(body) || body.startsWith('!') || LEGAL_RE.test(body);
}

function keepCssComment(body) {
  return body.startsWith('!') || LEGAL_RE.test(body);
}

// Hapus src[start, end) dari out; bila potongan itu satu-satunya isi
// barisnya, buang juga indentasi dan baris barunya.
function dropRange(src, start, end) {
  let lineStart = start;
  while (lineStart > 0 && (src[lineStart - 1] === ' ' || src[lineStart - 1] === '\t')) lineStart -= 1;
  let lineEnd = end;
  while (lineEnd < src.length && (src[lineEnd] === ' ' || src[lineEnd] === '\t')) lineEnd += 1;
  const atLineStart = lineStart === 0 || src[lineStart - 1] === '\n';
  if (atLineStart && src[lineEnd] === '\r' && src[lineEnd + 1] === '\n') return { cutStart: lineStart, next: lineEnd + 2 };
  if (atLineStart && (lineEnd === src.length || src[lineEnd] === '\n')) return { cutStart: lineStart, next: Math.min(src.length, lineEnd + 1) };
  return { cutStart: start, next: end };
}

export function stripCssComments(css) {
  let out = '';
  let i = 0;
  let copyFrom = 0;
  while (i < css.length) {
    const ch = css[i];
    if (ch === '"' || ch === "'") {
      i += 1;
      while (i < css.length && css[i] !== ch && css[i] !== '\n') i += css[i] === '\\' ? 2 : 1;
      i += 1;
      continue;
    }
    if (ch === '/' && css[i + 1] === '*') {
      const close = css.indexOf('*/', i + 2);
      const end = close < 0 ? css.length : close + 2;
      if (keepCssComment(css.slice(i + 2, close < 0 ? css.length : close))) { i = end; continue; }
      const { cutStart, next } = dropRange(css, i, end);
      // Komentar CSS juga pemisah token: `1px/**/solid` tidak boleh
      // menjadi `1pxsolid`.
      const glue = cutStart === i && /[\w.%#)-]/.test(css[i - 1] || '') && /[\w.#(-]/.test(css[next] || '') ? ' ' : '';
      out += css.slice(copyFrom, cutStart) + glue;
      copyFrom = next;
      i = next;
      continue;
    }
    i += 1;
  }
  return out + css.slice(copyFrom);
}

// Indeks penutup </name …> (case-insensitive) mulai dari `from`.
function findClose(html, name, from) {
  const re = new RegExp(`</${name}\\s*>`, 'ig');
  re.lastIndex = from;
  const m = re.exec(html);
  return m ? { start: m.index, end: m.index + m[0].length } : { start: html.length, end: html.length };
}

export function stripHtmlComments(html) {
  let out = '';
  let i = 0;
  let copyFrom = 0;
  const openTag = /<([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*>/y;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) break;
    if (html.startsWith('<!--', lt)) {
      const close = html.indexOf('-->', lt + 4);
      const end = close < 0 ? html.length : close + 3;
      if (keepHtmlComment(html.slice(lt + 4, close < 0 ? html.length : close))) { i = end; continue; }
      const { cutStart, next } = dropRange(html, lt, end);
      out += html.slice(copyFrom, cutStart);
      copyFrom = next;
      i = next;
      continue;
    }
    openTag.lastIndex = lt;
    const m = openTag.exec(html);
    if (!m) { i = lt + 1; continue; }
    const name = m[1].toLowerCase();
    const afterOpen = lt + m[0].length;
    if (RAW_TEXT.has(name)) {
      i = findClose(html, name, afterOpen).end;
      continue;
    }
    if (name === 'style') {
      const close = findClose(html, 'style', afterOpen);
      out += html.slice(copyFrom, afterOpen) + stripCssComments(html.slice(afterOpen, close.start));
      copyFrom = close.start;
      i = close.end;
      continue;
    }
    i = afterOpen;
  }
  return out + html.slice(copyFrom);
}
