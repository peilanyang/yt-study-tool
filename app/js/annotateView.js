// 截圖標註編輯器（F8）的畫面操作。圖形計算在 annotate.js。
'use strict';
import { $, $$, fmt, toast } from './util.js';
import { shots, shotsOrig, forgetShotUrl } from './store.js';
import { History } from './article.js';
import { adjustFmt } from './richtext.js';
import {
  COLORS, COLOR_NAMES, strokePx, fontPx, normalizeAnn, nextNum, shapeFromDrag, hitTest, moveShape, drawShapes, canvasMeasure,
} from './annotate.js';

let ctx, onSaved;
let note = null, orig = null, hadOrig = false, img = null;
let shapes = [], sel = -1, tool = 'rect', color = COLORS.red, wlevel = 'mid';
let zoom = 1, dirty = false, drag = null, editing = null;
const hist = new History(100);
const cv = () => $('#annCanvas');
const g2 = () => cv().getContext('2d');

export function initAnnotate(c, saved) {
  ctx = c; onSaved = saved;
  const dlg = $('#dlgAnn');
  $('.annColors').innerHTML = Object.entries(COLORS)
    .map(([k, hex]) => `<button data-color="${hex}" aria-label="${COLOR_NAMES[k]}" style="background:${hex}"></button>`).join('');
  $$('.annTools [data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
  $$('.annTools [data-color]').forEach((b) => b.addEventListener('click', () => setColor(b.dataset.color)));
  $$('.annTools [data-w]').forEach((b) => b.addEventListener('click', () => setWidth(b.dataset.w)));
  $('#annIn').addEventListener('click', () => setZoom(zoom * 1.25));
  $('#annOut').addEventListener('click', () => setZoom(zoom / 1.25));
  $('#annUndo').addEventListener('click', undo);
  $('#annRedo').addEventListener('click', redo);
  $('#annClear').addEventListener('click', () => { if (shapes.length) change(() => { shapes = []; sel = -1; }); });
  $('#annOrig').addEventListener('click', async () => {
    if (!hadOrig && !note.ann?.length && !shapes.length) { toast('這張截圖還沒有標註'); return; }
    if (!confirm('回到沒有標註的原圖並儲存？')) return;
    shapes = []; sel = -1;
    await save();
  });
  $('#annCancel').addEventListener('click', tryClose);
  $('#annSave').addEventListener('click', save);
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); if (editing) endText(false); else tryClose(); });
  dlg.addEventListener('keydown', onKey);
  const c2 = cv();
  c2.addEventListener('pointerdown', onDown);
  c2.addEventListener('pointermove', onMove);
  c2.addEventListener('pointerup', onUp);
  c2.addEventListener('dblclick', onDbl);
  const ti = $('#annText');
  ti.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); endText(true); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); endText(false); }
  });
  ti.addEventListener('blur', () => { if (editing) endText(true); });
  $('#annNote').addEventListener('input', () => { dirty = true; });
}

/** 開啟編輯器 */
export async function openAnnotate(n) {
  if (!n?.shotId) return;
  note = n;
  const saved = await shotsOrig.get(n.shotId);
  hadOrig = !!saved;
  orig = saved || await shots.get(n.shotId);
  if (!orig) { toast('找不到這張截圖'); return; }
  img = await createImageBitmap(orig);
  shapes = normalizeAnn(n.ann);
  sel = -1; dirty = false; drag = null; editing = null; hist.clear();
  const v = ctx.cur();
  $('#annTitle').textContent = n.t != null ? `截圖 ${fmt(n.t)}` : '截圖';
  $('#annSub').textContent = v?.title || '';
  $('#annNote').value = n.text || '';
  const c = cv(); c.width = img.width; c.height = img.height;
  setTool(tool); setColor(color); setWidth(wlevel);
  $('#dlgAnn').showModal();
  fitZoom();
  redraw();
}

function fitZoom() {
  const box = $('#annScroll');
  const z = Math.min((box.clientWidth - 8) / img.width, (box.clientHeight - 8) / img.height, 2);
  setZoom(z > 0 ? z : 1);
}
function setZoom(z) {
  zoom = Math.min(4, Math.max(0.1, z));
  const c = cv();
  c.style.width = Math.round(img.width * zoom) + 'px';
  c.style.height = Math.round(img.height * zoom) + 'px';
  $('#annPct').textContent = Math.round(zoom * 100) + '%';
}

function setTool(t) {
  if (editing) endText(true);
  tool = t;
  if (t !== 'select') sel = -1;
  $$('.annTools [data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
  cv().className = t === 'select' ? 'select' : t === 'text' ? 'text' : 'draw';
  if (img) redraw();
}
function setColor(hex) {
  color = hex;
  $$('.annTools [data-color]').forEach((b) => b.classList.toggle('on', b.dataset.color === hex));
  if (sel >= 0) change(() => { shapes[sel] = { ...shapes[sel], color }; });
}
function setWidth(w) {
  wlevel = w;
  $$('.annTools [data-w]').forEach((b) => b.classList.toggle('on', b.dataset.w === w));
  if (sel >= 0) {
    const s = shapes[sel];
    change(() => {
      shapes[sel] = s.type === 'text' || s.type === 'num' ? { ...s, size: fontPx(w, img.width) } : { ...s, width: strokePx(w, img.width) };
    });
  }
}
const style = () => ({ color, width: strokePx(wlevel, img.width) });

function redraw(preview = null) {
  const g = g2();
  g.clearRect(0, 0, img.width, img.height);
  g.drawImage(img, 0, 0);
  drawShapes(g, preview ? [...shapes, preview] : shapes, tool === 'select' ? sel : -1);
  $('#annUndo').disabled = !hist.canUndo();
  $('#annRedo').disabled = !hist.canRedo();
}

/** 修改圖形：先存快照再改，之後重畫 */
function change(fn) {
  hist.push(JSON.stringify(shapes));
  fn();
  dirty = true;
  redraw();
}
function undo() {
  const s = hist.undo(JSON.stringify(shapes));
  if (s === undefined) return;
  shapes = JSON.parse(s); sel = -1; dirty = true; redraw();
}
function redo() {
  const s = hist.redo(JSON.stringify(shapes));
  if (s === undefined) return;
  shapes = JSON.parse(s); sel = -1; dirty = true; redraw();
}

function toImg(e) {
  const r = cv().getBoundingClientRect();
  return { x: ((e.clientX - r.left) / r.width) * img.width, y: ((e.clientY - r.top) / r.height) * img.height };
}

function onDown(e) {
  if (editing) { endText(true); return; }
  const p = toImg(e);
  const measure = canvasMeasure(g2());
  if (tool === 'select') {
    sel = hitTest(shapes, p.x, p.y, 6 / zoom, measure);
    if (sel >= 0) { drag = { kind: 'move', last: p, before: JSON.stringify(shapes), moved: false }; cv().setPointerCapture(e.pointerId); cv().className = 'move'; }
    redraw();
    return;
  }
  if (tool === 'text') {
    const i = hitTest(shapes, p.x, p.y, 6 / zoom, measure);
    if (i >= 0 && shapes[i].type === 'text') startText(shapes[i].x, shapes[i].y, i);
    else startText(p.x, p.y, -1);
    return;
  }
  if (tool === 'num') {
    change(() => { shapes.push({ type: 'num', x: Math.round(p.x), y: Math.round(p.y), n: nextNum(shapes), size: fontPx(wlevel, img.width), color }); });
    return;
  }
  drag = { kind: 'draw', p0: p };
  cv().setPointerCapture(e.pointerId);
}

function onMove(e) {
  if (!drag) return;
  const p = toImg(e);
  if (drag.kind === 'move') {
    const dx = p.x - drag.last.x, dy = p.y - drag.last.y;
    if (!drag.moved && Math.hypot(dx, dy) < 1) return;
    drag.moved = true;
    shapes[sel] = moveShape(shapes[sel], dx, dy);
    drag.last = p;
    redraw();
  } else {
    redraw(shapeFromDrag(tool, drag.p0, p, style(), e.shiftKey));
  }
}

function onUp(e) {
  if (!drag) return;
  const d = drag; drag = null;
  if (d.kind === 'move') {
    cv().className = 'select';
    if (d.moved) { hist.push(d.before); dirty = true; }
    redraw();
    return;
  }
  const s = shapeFromDrag(tool, d.p0, toImg(e), style(), e.shiftKey);
  if (s) change(() => { shapes.push(s); }); else redraw();
}

function onDbl(e) {
  if (tool !== 'select') return;
  const p = toImg(e);
  const i = hitTest(shapes, p.x, p.y, 6 / zoom, canvasMeasure(g2()));
  if (i >= 0 && shapes[i].type === 'text') startText(shapes[i].x, shapes[i].y, i);
}

/* ---------- 文字輸入框 ---------- */
function startText(x, y, index) {
  const ti = $('#annText');
  const size = index >= 0 ? shapes[index].size : fontPx(wlevel, img.width);
  editing = { x, y, index, size };
  ti.value = index >= 0 ? shapes[index].text : '';
  ti.style.left = x * zoom + 'px';
  ti.style.top = y * zoom + 'px';
  ti.style.fontSize = Math.max(12, size * zoom) + 'px';
  ti.style.color = index >= 0 ? shapes[index].color : color;
  ti.hidden = false;
  if (index >= 0) { sel = -1; redraw(); }
  setTimeout(() => ti.focus(), 0);
}
function endText(commit) {
  const ed = editing; editing = null;
  const ti = $('#annText');
  ti.hidden = true;
  if (!ed) return;
  const text = ti.value.trim().slice(0, 300);
  if (!commit) return;
  if (ed.index >= 0) {
    const old = shapes[ed.index];
    if (text === old.text) return;
    change(() => { if (text) shapes[ed.index] = { ...old, text }; else shapes.splice(ed.index, 1); });
  } else if (text) {
    change(() => { shapes.push({ type: 'text', x: Math.round(ed.x), y: Math.round(ed.y), text, size: ed.size, color }); });
  }
}

function onKey(e) {
  if (e.target.tagName === 'INPUT') return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); redo(); return; }
  if ((k === 'delete' || k === 'backspace') && sel >= 0) { e.preventDefault(); change(() => { shapes.splice(sel, 1); sel = -1; }); }
}

function tryClose() {
  if (dirty && !confirm('標註還沒儲存，確定要離開？')) return;
  $('#dlgAnn').close();
}

async function compose() {
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  drawShapes(g, shapes);
  return new Promise((r) => c.toBlob(r, 'image/png'));
}

async function save() {
  if (editing) endText(true);
  const id = note.shotId;
  try {
    if (!shapes.length) {
      if (hadOrig) { await shots.set(id, orig); await shotsOrig.del(id); }
      delete note.ann;
    } else {
      if (!hadOrig) await shotsOrig.set(id, orig);
      await shots.set(id, await compose());
      note.ann = shapes.map((s) => ({ ...s }));
    }
  } catch (err) { toast('儲存失敗：' + err.message); return; }
  const text = $('#annNote').value;
  if (text !== note.text) {
    const f = adjustFmt(note.text, text, note.fmt);
    note.text = text;
    if (f.length) note.fmt = f; else delete note.fmt;
  }
  note.updatedAt = Date.now();
  forgetShotUrl(id);
  ctx.touch();
  dirty = false;
  $('#dlgAnn').close();
  toast(shapes.length ? '標註已儲存' : '已還原原圖');
  onSaved(note);
}
