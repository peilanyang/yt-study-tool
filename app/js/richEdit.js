// 文字格式（F14）的編輯框操作：選取位置、套用格式、貼上純文字。格式計算在 richtext.js。
'use strict';
import { fromDom, toHtml, toggleMark, hasMark } from './richtext.js';
import { toast } from './util.js';

/** 目前選取範圍在編輯框純文字中的位置；選取不在框內回 null */
export function selOffsets(el) {
  const sel = getSelection();
  if (!sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  if (!el.contains(r.startContainer) || !el.contains(r.endContainer)) return null;
  const pos = (node, off) => {
    const pre = document.createRange();
    pre.selectNodeContents(el);
    pre.setEnd(node, off);
    return fromDom(pre.cloneContents(), false).text.length;
  };
  return { s: pos(r.startContainer, r.startOffset), e: pos(r.endContainer, r.endOffset) };
}

/** 純文字位置 → DOM 節點與位移 */
function locate(el, pos) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n;
  while ((n = walker.nextNode())) {
    if (n.nodeType === 3) {
      if (pos <= n.nodeValue.length) return [n, pos];
      pos -= n.nodeValue.length;
    } else if (n.nodeName === 'BR') {
      const i = [...n.parentNode.childNodes].indexOf(n);
      if (pos === 0) return [n.parentNode, i];
      pos -= 1;
      if (pos === 0) return [n.parentNode, i + 1];
    }
  }
  return [el, el.childNodes.length];
}

/** 依純文字位置設定選取範圍 */
export function setSel(el, s, e = s) {
  const r = document.createRange();
  r.setStart(...locate(el, s));
  r.setEnd(...locate(el, e));
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
}

/** 對編輯框目前的選取套用格式；成功回 true，並觸發 input 事件讓呼叫端存檔 */
export function applyMark(el, mark) {
  const off = selOffsets(el);
  if (!off || off.s === off.e) { toast('請先選取要加格式的文字'); return false; }
  const { text, fmt } = fromDom(el);
  const next = toggleMark(text, fmt, off.s, off.e, mark);
  el.innerHTML = toHtml(text, next);
  setSel(el, off.s, off.e);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}

/** 選取範圍的格式狀態（按鈕亮起用） */
export function markState(el) {
  const off = el && selOffsets(el);
  if (!off) return {};
  const { text, fmt } = fromDom(el);
  return { u: hasMark(text, fmt, off.s, off.e, 'u'), r: hasMark(text, fmt, off.s, off.e, 'r'), b: hasMark(text, fmt, off.s, off.e, 'b') };
}

/**
 * 讓 root 內的編輯框支援：Ctrl+U 底線、貼上只貼純文字。
 * @param {Element} root
 * @param {string} selector 編輯框的選擇器
 */
export function enhance(root, selector) {
  root.addEventListener('keydown', (e) => {
    const el = e.target.closest?.(selector);
    if (!el || el.contentEditable !== 'true') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'u') { e.preventDefault(); applyMark(el, 'u'); }
    // 瀏覽器內建的 Ctrl+B / Ctrl+I 會插入我們不保存的標記，擋掉
    if ((e.ctrlKey || e.metaKey) && ['b', 'i'].includes(e.key.toLowerCase())) e.preventDefault();
  });
  root.addEventListener('paste', (e) => {
    const el = e.target.closest?.(selector);
    if (!el || el.contentEditable !== 'true') return;
    e.preventDefault();
    const t = e.clipboardData?.getData('text/plain') || '';
    document.execCommand('insertText', false, t);
  });
  root.addEventListener('drop', (e) => { if (e.target.closest?.(selector)) e.preventDefault(); });
}

/**
 * 格式按鈕列：按鈕上有 data-mark（u / r / b / clear）。按下時不搶走焦點，套用到 getEl() 回傳的編輯框。
 */
export function bindToolbar(bar, getEl) {
  bar.addEventListener('mousedown', (e) => { if (e.target.closest('[data-mark]')) e.preventDefault(); });
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mark]');
    if (!b) return;
    const el = getEl();
    if (!el) { toast('請先在筆記或文章中選取要加格式的文字'); return; }
    applyMark(el, b.dataset.mark);
  });
}

/** 焦點所在、符合選擇器的編輯框 */
export function focusedEditor(selector) {
  const sel = getSelection();
  const n = sel.anchorNode;
  const el = n && (n.nodeType === 1 ? n : n.parentElement)?.closest(selector);
  return el && el.contentEditable === 'true' ? el : null;
}

/** 格式按鈕列的 HTML（自己產生，不含外來文字） */
export const TOOLBAR_HTML = '<button type="button" data-mark="u" title="底線（Ctrl+U）"><u>U</u> 底線</button>'
  + '<button type="button" data-mark="r" title="紅字" class="mk-r">紅字</button>'
  + '<button type="button" data-mark="b" title="藍字" class="mk-b">藍字</button>'
  + '<button type="button" data-mark="clear" title="清除格式">清除格式</button>';
