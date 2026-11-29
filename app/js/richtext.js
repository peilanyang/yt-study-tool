// 文字格式（F14）：底線、紅字、藍字。文字本身維持純文字，格式以範圍清單 fmt 另存：
// [{ s, e, u?: true, c?: 'r' | 'b' }]，s 含、e 不含（JavaScript 字串位置）。
'use strict';
import { esc } from './util.js';

const COLORS = ['r', 'b'];
const same = (a, b) => !!a.u === !!b.u && (a.c || null) === (b.c || null);
const empty = (a) => !a.u && !a.c;

/** 每個字的格式陣列 */
function perChar(len, fmt) {
  const arr = Array.from({ length: len }, () => ({}));
  for (const f of fmt || []) {
    for (let i = Math.max(0, f.s); i < Math.min(len, f.e); i++) {
      if (f.u) arr[i].u = true;
      if (f.c) arr[i].c = f.c;
    }
  }
  return arr;
}

/** 每個字的格式 → 合併成範圍清單 */
function compress(arr) {
  const out = [];
  for (let i = 0; i < arr.length; i++) {
    const a = arr[i];
    if (empty(a)) continue;
    const last = out[out.length - 1];
    if (last && last.e === i && same(last, a)) { last.e = i + 1; continue; }
    out.push({ s: i, e: i + 1, ...(a.u ? { u: true } : {}), ...(a.c ? { c: a.c } : {}) });
  }
  return out;
}

/** 讀入時整理：只接受預期欄位、範圍限制在文字長度內、合併相鄰相同格式（資安規範 3.6） */
export function normFmt(list, len) {
  if (!Array.isArray(list) || !len) return [];
  const clean = list.slice(0, 5000)
    .filter((f) => f && Number.isInteger(f.s) && Number.isInteger(f.e))
    .map((f) => ({ s: f.s, e: f.e, u: f.u === true, c: COLORS.includes(f.c) ? f.c : null }));
  return compress(perChar(len, clean));
}

/** 比較兩份格式是否相同 */
export function sameFmt(a, b) {
  return JSON.stringify(a || []) === JSON.stringify(b || []);
}

/** 拆成連續片段 [{ text, u, c }]，畫面與匯出用 */
export function runs(text, fmt) {
  text = String(text ?? '');
  const arr = perChar(text.length, fmt);
  const out = [];
  for (let i = 0; i < text.length; i++) {
    const last = out[out.length - 1];
    if (last && same(last, arr[i])) last.text += text[i];
    else out.push({ text: text[i], u: !!arr[i].u, c: arr[i].c || null });
  }
  return out;
}

/**
 * 對 [s, e) 套用或取消格式。mark：'u' 底線、'r' 紅字、'b' 藍字、'clear' 清除。
 * 選取範圍全部已有該格式時取消，否則套用。
 */
export function toggleMark(text, fmt, s, e, mark) {
  const len = String(text ?? '').length;
  s = Math.max(0, Math.min(len, s)); e = Math.max(s, Math.min(len, e));
  const arr = perChar(len, fmt);
  if (s === e) return compress(arr);
  const range = arr.slice(s, e);
  if (mark === 'clear') for (let i = s; i < e; i++) arr[i] = {};
  else if (mark === 'u') {
    const all = range.every((a) => a.u);
    for (let i = s; i < e; i++) { if (all) delete arr[i].u; else arr[i].u = true; }
  } else if (COLORS.includes(mark)) {
    const all = range.every((a) => a.c === mark);
    for (let i = s; i < e; i++) { if (all) delete arr[i].c; else arr[i].c = mark; }
  }
  return compress(arr);
}

/** 選取範圍內是否全部有某格式（按鈕顯示用） */
export function hasMark(text, fmt, s, e, mark) {
  if (s >= e) return false;
  const arr = perChar(String(text ?? '').length, fmt).slice(s, e);
  return arr.length > 0 && arr.every((a) => (mark === 'u' ? a.u : a.c === mark));
}

/**
 * 文字被修改後，讓格式跟著文字移動：比對前後相同的開頭與結尾，
 * 中間新打的字沿用前一個字的格式，刪掉的字格式一起刪。
 */
export function adjustFmt(oldText, newText, fmt) {
  oldText = String(oldText ?? ''); newText = String(newText ?? '');
  if (!fmt || !fmt.length) return [];
  if (oldText === newText) return compress(perChar(newText.length, fmt));
  let p = 0;
  while (p < oldText.length && p < newText.length && oldText[p] === newText[p]) p++;
  let q = 0;
  while (q < oldText.length - p && q < newText.length - p && oldText[oldText.length - 1 - q] === newText[newText.length - 1 - q]) q++;
  const old = perChar(oldText.length, fmt);
  const insLen = newText.length - p - q;
  const inherit = p > 0 ? { ...old[p - 1] } : {};
  const arr = [...old.slice(0, p), ...Array.from({ length: insLen }, () => ({ ...inherit })), ...old.slice(oldText.length - q)];
  return compress(arr);
}

/** 取 [s, e) 範圍的格式，位置從 0 開始 */
export function sliceFmt(fmt, s, e) {
  return (fmt || []).filter((f) => f.e > s && f.s < e)
    .map((f) => ({ ...f, s: Math.max(f.s, s) - s, e: Math.min(f.e, e) - s }));
}

/** 把 b 的格式接在位置 offset 之後（合併段落用） */
export function concatFmt(fa, offset, fb) {
  return [...(fa || []), ...(fb || []).map((f) => ({ ...f, s: f.s + offset, e: f.e + offset }))];
}

/** 去掉頭尾空白，格式位置跟著調整 */
export function trimRich(text, fmt) {
  text = String(text ?? '');
  const lead = text.length - text.trimStart().length;
  const t = text.trim();
  return { text: t, fmt: normFmt(sliceFmt(fmt, lead, lead + t.length), t.length) };
}

/** 轉成畫面用 HTML（文字一律跳脫，資安規範 3.2）；換行用 <br> */
export function toHtml(text, fmt) {
  text = String(text ?? '');
  let out = runs(text, fmt).map((r) => {
    const body = esc(r.text).replace(/\n/g, '<br>');
    const cls = [r.u ? 'fu' : '', r.c === 'r' ? 'fr' : r.c === 'b' ? 'fb' : ''].filter(Boolean).join(' ');
    return cls ? `<span class="${cls}">${body}</span>` : body;
  }).join('');
  if (text.endsWith('\n')) out += '<br>'; // 讓最後一行空行顯示得出來
  return out;
}

/**
 * 從編輯框的 DOM 讀回文字與格式。只認得我們自己產生的 span class（fu / fr / fb）、
 * <u>、<br> 與區塊元素，其他標記一律當純文字。
 * @param {Node} root 元素或 DocumentFragment
 * @param {boolean} [dropTrailingBr] 最後一個子節點是 <br> 時不算（瀏覽器的佔位換行）
 */
export function fromDom(root, dropTrailingBr = true) {
  const parts = [];
  const push = (t, u, c) => { if (t) parts.push({ t, u, c }); };
  const lastChar = () => (parts.length ? parts[parts.length - 1].t.slice(-1) : '');
  (function walk(node, u, c) {
    const kids = node.childNodes || [];
    for (const ch of kids) {
      if (ch.nodeType === 3) { push(ch.nodeValue, u, c); continue; }
      if (ch.nodeType !== 1) continue;
      const name = String(ch.nodeName).toUpperCase();
      if (name === 'BR') {
        if (dropTrailingBr && node === root && ch === kids[kids.length - 1]) continue;
        push('\n', u, c); continue;
      }
      const cls = ` ${ch.className || ''} `;
      const u2 = u || name === 'U' || cls.includes(' fu ');
      const c2 = cls.includes(' fr ') ? 'r' : cls.includes(' fb ') ? 'b' : c;
      if ((name === 'DIV' || name === 'P') && parts.length && lastChar() !== '\n') push('\n', u, c);
      walk(ch, u2, c2);
    }
  })(root, false, null);
  let text = '';
  const fmt = [];
  for (const p of parts) {
    if (p.u || p.c) fmt.push({ s: text.length, e: text.length + p.t.length, ...(p.u ? { u: true } : {}), ...(p.c ? { c: p.c } : {}) });
    text += p.t;
  }
  return { text, fmt: normFmt(fmt, text.length) };
}
