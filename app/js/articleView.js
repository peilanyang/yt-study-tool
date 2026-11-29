// 整篇文章（F12）畫面：閱讀、編輯、復原 / 重做、還原原始逐字稿、單段重新翻譯。
// 版面：左邊文章、右邊小播放器（同一個 YouTube 播放器，只用 CSS 換位置，不重新載入）。
'use strict';
import { $, $$, html, raw, setHtml, fmt, toast } from './util.js';
import { fromDom, toHtml, trimRich, sameFmt } from './richtext.js';
import { enhance, bindToolbar, focusedEditor, selOffsets, TOOLBAR_HTML } from './richEdit.js';
import {
  getParas, ensureArticle, setText, removePara, mergeNext, splitPara, insertMine, setZh,
  chapterSlots, paraIndexAt, buildParaTranslatePrompt, cleanParaReply, toPlainText, History,
} from './article.js';
import { displayChapters } from './chapters.js';
import * as player from './player.js';

const COLORS = { A: 'var(--A)', B: 'var(--B)', C: 'var(--C)', D: 'var(--D)' };
let ctx;
let active = false;
let editing = false;
let lastIdx = -2;
let savedAt = 0;
let caret = null; // { id, offset }：最後一次游標位置（給「從游標處分段」用）
let focusSnap = null; // 開始改字前的快照
let trId = null; // 正在重新翻譯的段落
const history = new History(50);

export function isActive() { return active; }

export function initArticle(c) {
  ctx = c;
  $('#bArticle').addEventListener('click', open);
  $('#arBack').addEventListener('click', close);
  $('#arEdit').addEventListener('click', () => { editing = !editing; render(); });
  $('#arUndo').addEventListener('click', () => step('undo'));
  $('#arRedo').addEventListener('click', () => step('redo'));
  $('#arRestore').addEventListener('click', restore);
  $('#arCopy').addEventListener('click', copyAll);
  $('#arView').addEventListener('click', (e) => {
    const v = e.target.dataset.view;
    if (!v || e.target.disabled) return;
    ctx.state.settings.view = v; ctx.save(); render();
  });
  const body = $('#arBody');
  body.addEventListener('click', onClick);
  body.addEventListener('focusin', (e) => { if (e.target.dataset.f) focusSnap = snap(); });
  body.addEventListener('focusout', onBlur);
  body.addEventListener('keydown', onKey);
  enhance(body, 'p[data-f]');
  $('#arFmt').innerHTML = TOOLBAR_HTML;
  bindToolbar($('#arFmt'), () => focusedEditor('#arBody p[data-f]'));
  document.addEventListener('selectionchange', trackCaret);
  $('#arNoteSave').addEventListener('click', saveNote);
  $('#arNoteIn').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveNote(); } });
  initParaTranslate();
  setInterval(follow, 300);
}

/* ---------- 開啟 / 關閉 ---------- */
function open() {
  const v = ctx.cur();
  if (!v || !v.segs.length) { toast('這部影片還沒有逐字稿'); return; }
  active = true;
  editing = false;
  history.clear();
  savedAt = v.article ? v.article.updatedAt : 0;
  document.body.classList.remove('theater');
  document.body.classList.add('article');
  for (const p of ['tr', 'sh', 'nt']) $('#tab-' + p).hidden = true;
  $('#tab-ar').hidden = false;
  render();
  $('#arBody').scrollTop = 0;
}

export function close() {
  if (!active) return;
  active = false;
  document.body.classList.remove('article');
  document.body.classList.toggle('theater', !!ctx.state.settings.theater);
  $('#tab-ar').hidden = true;
  ctx.switchTab('tr');
}

/* ---------- 顯示 ---------- */
export function render() {
  if (!active) return;
  const v = ctx.cur();
  if (!v || !v.segs.length) { close(); return; }
  lastIdx = -2;
  const paras = getParas(v);
  const chs = displayChapters(v);
  const slots = chapterSlots(paras, chs);
  const translated = paras.some((p) => p.zh);
  let view = ctx.state.settings.view;
  if (!translated) view = 'o';

  $$('#arView button').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.view === view));
    b.disabled = b.dataset.view !== 'o' && !translated;
    b.title = b.disabled ? '先在逐字稿按「翻譯成中文」才能使用' : '';
  });
  const eb = $('#arEdit');
  eb.setAttribute('aria-pressed', String(editing));
  eb.textContent = editing ? '✓ 完成編輯' : '✎ 編輯';
  eb.className = editing ? 'primary' : '';
  $('#arUndo').hidden = $('#arRedo').hidden = $('#arFmt').hidden = !editing;
  $('#arUndo').disabled = !history.canUndo();
  $('#arRedo').disabled = !history.canRedo();
  $('#arRestore').hidden = !v.article;
  updateStatus(v);

  const dur = v.segs[v.segs.length - 1].t;
  const meta = [`${fmt(dur)}`, chs.length ? `${chs.length} 個章節` : '', `${paras.length} 段`,
    editing ? '點文字直接修改；離開文字框就自動儲存' : '按「✎ 編輯」可修改、刪除、合併、分段、加上自己的內容'].filter(Boolean).join(' · ');

  setHtml($('#arBody'), html`
    <article class="art ${editing ? 'editing' : ''}">
      <h1>${v.title || v.ytId}</h1>
      <div class="meta">${meta}</div>
      ${editing ? html`<button class="addmine" data-ins="">＋ 在最前面插入我的段落</button>` : ''}
      ${paras.map((p, i) => [
        (slots.get(i) || []).map((c) => chapterHtml(c, view)),
        paraHtml(v, p, i, view, paras.length),
      ])}
    </article>`);
}

function chapterHtml(c, view) {
  const title = view === 'z' && c.zhTitle ? c.zhTitle : c.title;
  const sum = view !== 'o' && c.zhSummary ? c.zhSummary : c.summary;
  return html`<h2 class="ach"><button class="ct" data-seek="${c.t}">${fmt(c.t)}</button><span>${title}</span></h2>
    ${view === 'bi' && c.zhTitle ? html`<div class="achz">${c.zhTitle}</div>` : ''}
    ${sum ? html`<p class="achs">${sum}</p>` : ''}`;
}

function paraHtml(v, p, i, view, total) {
  const ce = editing ? 'true' : 'false';
  const tools = editing ? html`<div class="atools">
      ${total > 1 ? html`<button data-del="${p.id}">刪除此段</button>` : ''}
      ${i < total - 1 ? html`<button data-merge="${p.id}">與下一段合併</button>` : ''}
      <button data-split="${p.id}" title="先在文字中點一下要切開的位置">從游標處分段</button>
      <button class="addmine" data-ins="${p.id}">＋ 在下面插入我的段落</button>
    </div>` : '';
  if (p.kind === 'mine') {
    return html`<section class="ap mine" data-id="${p.id}">
      <span class="lbl">我的補充</span>
      <div><p class="at" data-f="text" data-id="${p.id}" contenteditable="${ce}" data-ph="寫下你的補充…">${raw(toHtml(p.text, p.fmt))}</p>${tools}</div>
    </section>`;
  }
  const showZh = view !== 'o' && p.zh;
  const showO = view !== 'z' || !p.zh;
  const who = p.sp ? html`<b class="who" style="color:${COLORS[p.sp] || '#666'}">${v.speakers?.[p.sp] || p.sp}</b>` : '';
  const stale = p.zhStale && p.zh && view !== 'o'
    ? html`<div class="stale">原文已修改，這段翻譯可能不符 <button data-retr="${p.id}">重新翻譯這段</button></div>` : '';
  const needTr = editing && view !== 'o' && !p.zh
    ? html`<div class="stale">這段還沒有翻譯 <button data-retr="${p.id}">翻譯這段</button></div>` : '';
  return html`<section class="ap" data-id="${p.id}" data-i="${i}">
    <button class="ts" data-seek="${p.t}" title="從這裡播放">▶ ${fmt(p.t)}</button>
    <div>
      ${who}
      ${showO ? html`<p class="at" data-f="text" data-id="${p.id}" contenteditable="${ce}">${raw(toHtml(p.text, p.fmt))}</p>` : ''}
      ${showZh ? html`<p class="az ${view === 'z' ? 'main' : ''}" data-f="zh" data-id="${p.id}" contenteditable="${ce}">${raw(toHtml(p.zh, p.zhFmt))}</p>` : ''}
      ${stale}${needTr}${tools}
    </div>
  </section>`;
}

function updateStatus(v) {
  const el = $('#arStatus');
  if (!v.article) { el.textContent = '顯示原始逐字稿（尚未編輯）'; el.className = 'hint'; return; }
  const d = new Date(savedAt || v.article.updatedAt);
  el.textContent = `✓ 已自動儲存 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  el.className = 'saved';
}

/* ---------- 編輯 ---------- */
const snap = () => { const v = ctx.cur(); return v && v.article ? JSON.stringify(v.article.paras) : null; };

/** 套用一個編輯動作：先存快照（可復原），再改、儲存、重畫 */
function apply(fn, before = snap()) {
  const v = ctx.cur();
  const paras = ensureArticle(v);
  const result = fn(paras);
  if (result === false || result == null) { if (before === null) v.article = null; return result; }
  history.push(before);
  commit(v);
  return result;
}

function commit(v, rerender = true) {
  if (v.article) v.article.updatedAt = savedAt = Date.now();
  ctx.touch();
  if (rerender) render(); else { updateStatus(v); $('#arUndo').disabled = !history.canUndo(); $('#arRedo').disabled = !history.canRedo(); }
}

function onBlur(e) {
  const el = e.target;
  if (!el.dataset || !el.dataset.f || el.contentEditable !== 'true') return;
  if (el.dataset.done) return; // 已經由 Enter 分段處理過；重畫時舊元素被移除也會觸發 blur，不能再存一次
  const v = ctx.cur();
  const { text: val, fmt: valFmt } = readRich(el);
  const fk = el.dataset.f === 'text' ? 'fmt' : 'zhFmt';
  const before = focusSnap;
  focusSnap = null;
  if (!val) {
    // 我的補充清空 = 刪掉這段；逐字稿段落不允許清空
    const p = getParas(v).find((x) => x.id === el.dataset.id);
    if (p && p.kind === 'mine') { apply((ps) => removePara(ps, p.id), before); return; }
    el.innerHTML = p ? toHtml(p[el.dataset.f], p[fk]) : '';
    return;
  }
  const cur = getParas(v).find((x) => x.id === el.dataset.id);
  if (!cur || (cur[el.dataset.f] === val && sameFmt(cur[fk], valFmt))) return; // 沒改：不另存（維持「未編輯」）
  const paras = ensureArticle(v);
  const p = paras.find((x) => x.id === el.dataset.id);
  const staleBefore = p.zhStale;
  if (!setText(paras, el.dataset.id, el.dataset.f, val, valFmt)) return;
  history.push(before);
  // 焦點移到另一段文字時先不重畫，避免打斷輸入；翻譯狀態有變才重畫
  const needRender = p.zhStale !== staleBefore;
  commit(v, false);
  if (needRender) setTimeout(() => { if (!$('#arBody [contenteditable=true]:focus')) render(); }, 30);
}

function onKey(e) {
  const el = e.target;
  if (!el.dataset || !el.dataset.f) return;
  if (e.key === 'Escape') { e.preventDefault(); el.blur(); return; }
  if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); document.execCommand('insertLineBreak'); return; }
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    if (el.dataset.f !== 'text') { el.blur(); return; }
    // Enter：從游標處分段
    el.dataset.done = '1';
    const offset = caretOffset(el);
    const id = el.dataset.id;
    const before = focusSnap;
    focusSnap = null;
    const v = ctx.cur();
    const paras = ensureArticle(v);
    const r = readRich(el);
    setText(paras, id, 'text', r.text, r.fmt);
    const newId = splitPara(paras, id, offset);
    if (!newId) { if (before !== snap()) { history.push(before); commit(v, false); } el.blur(); return; }
    history.push(before);
    commit(v);
    focusPara(newId, true);
  }
}

function onClick(e) {
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if (d.seek) return player.seek(Number(d.seek));
  if (d.del) {
    if (!confirm('刪除這一段？（可以按「復原」救回來）')) return;
    return apply((ps) => removePara(ps, d.del));
  }
  if (d.merge) return apply((ps) => mergeNext(ps, d.merge));
  if (d.split) {
    if (!caret || caret.id !== d.split) { toast('請先在這一段的文字中點一下要切開的位置'); return; }
    const off = caret.offset;
    if (apply((ps) => splitPara(ps, d.split, off)) == null) toast('游標在段落開頭或結尾，無法分段');
    return;
  }
  if (d.ins != null) {
    const id = apply((ps) => insertMine(ps, d.ins || null));
    if (id) focusPara(id);
    return;
  }
  if (d.retr) openParaTranslate(d.retr);
}

function focusPara(id, atStart = false) {
  const el = $(`#arBody p[data-id="${CSS.escape(id)}"][data-f="text"]`);
  if (!el) return;
  el.focus();
  el.scrollIntoView({ block: 'nearest' });
  const sel = getSelection(), r = document.createRange();
  r.selectNodeContents(el);
  r.collapse(atStart);
  sel.removeAllRanges(); sel.addRange(r);
}

/** 編輯框的文字與格式（去掉頭尾空白） */
function readRich(el) {
  const r = fromDom(el);
  return trimRich(r.text, r.fmt);
}

/** 游標在去掉頭尾空白後文字中的位置 */
function caretOffset(el) {
  const off = selOffsets(el);
  if (!off) return -1;
  const t = fromDom(el).text;
  return Math.max(0, off.s - (t.length - t.trimStart().length));
}

function trackCaret() {
  if (!active || !editing) return;
  const sel = getSelection();
  const el = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)?.closest('#arBody p[data-f="text"]');
  if (el) caret = { id: el.dataset.id, offset: caretOffset(el) };
}

function step(dir) {
  const v = ctx.cur();
  const target = history[dir](snap());
  if (target === undefined) return;
  v.article = target == null ? null : { paras: JSON.parse(target), updatedAt: Date.now() };
  commit(v);
  toast(dir === 'undo' ? '已復原' : '已重做');
}

function restore() {
  const v = ctx.cur();
  if (!v.article) return;
  if (!confirm('還原成原始逐字稿？你的修改、刪除與「我的補充」都會清除。（之後還可以按「復原」救回來）')) return;
  history.push(snap());
  v.article = null;
  commit(v);
  toast('已還原原始逐字稿');
}

async function copyAll() {
  const v = ctx.cur();
  if (!v) return;
  const view = getParas(v).some((p) => p.zh) ? ctx.state.settings.view : 'o';
  const text = `${v.title || v.ytId}\nhttps://www.youtube.com/watch?v=${v.ytId}\n\n` + toPlainText(getParas(v), displayChapters(v), v.speakers, view, fmt);
  try { await navigator.clipboard.writeText(text); toast('已複製全文'); } catch { toast('複製失敗，請允許瀏覽器使用剪貼簿'); }
}

/* ---------- 跟著播放 ---------- */
function follow() {
  if (!active || !player.isReady()) return;
  const v = ctx.cur();
  if (!v) return;
  const i = paraIndexAt(getParas(v), player.now());
  if (i === lastIdx) return;
  $('#arBody .ap.cur')?.classList.remove('cur');
  const el = $(`#arBody .ap[data-i="${i}"]`);
  if (el) {
    el.classList.add('cur');
    if ($('#arFollow').checked && player.isPlaying() && !$('#arBody [contenteditable=true]:focus')) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  lastIdx = i;
}

/* ---------- 右側小播放器旁的筆記 ---------- */
export function focusNote() { $('#arNoteIn').focus(); }

function saveNote() {
  const text = $('#arNoteIn').value.trim();
  if (!text) return;
  ctx.addNote(player.now(), text);
  $('#arNoteIn').value = '';
  toast(`已存筆記 ${fmt(player.now())}（在「筆記」頁籤）`);
}

/* ---------- 單段重新翻譯 ---------- */
function initParaTranslate() {
  const dlg = $('#dlgParaTr');
  $$('[data-close]', dlg).forEach((b) => b.addEventListener('click', () => dlg.close()));
  $('#ptCopy').addEventListener('click', async () => {
    const p = getParas(ctx.cur()).find((x) => x.id === trId);
    if (!p) return;
    try { await navigator.clipboard.writeText(buildParaTranslatePrompt(p.text, ctx.state.settings.lang)); toast('已複製，請貼到 Claude 對話送出'); }
    catch { toast('複製失敗，請允許瀏覽器使用剪貼簿'); }
  });
  $('#ptSave').addEventListener('click', () => {
    let zh;
    try { zh = cleanParaReply($('#ptIn').value); } catch (e) { $('#ptInfo').textContent = e.message; return; }
    const id = trId;
    apply((ps) => setZh(ps, id, zh));
    dlg.close();
    toast('已更新這段翻譯');
  });
}

function openParaTranslate(id) {
  const p = getParas(ctx.cur()).find((x) => x.id === id);
  if (!p) return;
  trId = id;
  $('#ptSrc').textContent = p.text;
  $('#ptIn').value = '';
  $('#ptInfo').textContent = '';
  $('#dlgParaTr').showModal();
}
