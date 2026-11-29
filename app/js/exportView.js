// 匯出視窗（F9）：勾選內容後下載 Word、列印成 PDF 或下載 Markdown。內容組裝在 export.js，Word 檔在 docx.js。
'use strict';
import { $, $$, download, safeName, toast } from './util.js';
import { buildExportDoc, toPrintHtml, stamp } from './export.js';
import { buildDocx } from './docx.js';
import { getParas } from './article.js';
import { shots, shotUrl, flush } from './store.js';
import { exportMd } from './backup.js';

let ctx;
const opt = { notes: true, shots: true, transcript: true, lang: 'bi' };

export function initExport(c) {
  ctx = c;
  const dlg = $('#dlgExport');
  $('#btnExport').addEventListener('click', open);
  $('#arExport').addEventListener('click', open);
  $$('[data-close]', dlg).forEach((b) => b.addEventListener('click', () => dlg.close()));
  for (const id of ['exNotes', 'exShots', 'exTr', 'exLang']) $('#' + id).addEventListener('change', readOpts);
  $('#exDocx').addEventListener('click', () => run(saveDocx));
  $('#exPdf').addEventListener('click', () => run(printPdf));
  $('#exMd').addEventListener('click', () => { exportMd(); dlg.close(); });
  addEventListener('afterprint', () => { document.body.classList.remove('printing'); $('#printRoot').innerHTML = ''; });
}

function open() {
  const v = ctx.cur();
  if (!v) { toast('請先選擇影片'); return; }
  $('#exNotes').checked = opt.notes;
  $('#exShots').checked = opt.shots;
  $('#exTr').checked = opt.transcript;
  $('#exLang').value = opt.lang;
  $('#exVideo').textContent = v.title || v.ytId;
  readOpts();
  $('#dlgExport').showModal();
}

function readOpts() {
  const v = ctx.cur();
  opt.notes = $('#exNotes').checked;
  opt.shots = $('#exShots').checked;
  opt.transcript = $('#exTr').checked;
  opt.lang = $('#exLang').value;
  const nNotes = v.notes.filter((n) => n.text.trim()).length;
  const nShots = v.notes.filter((n) => n.shotId).length;
  const paras = v.segs.length ? getParas(v) : [];
  const translated = paras.some((p) => p.zh);
  $('#exLang').disabled = !opt.transcript || !translated;
  $('#exLangHint').textContent = paras.length && !translated ? '（還沒翻譯，只有原文）' : '';
  $('#exTrInfo').textContent = paras.length ? `${paras.length} 段，${v.article ? '整篇文章編輯後的版本' : '原始逐字稿'}` : '這部影片還沒有逐字稿';
  $('#exNotesInfo').textContent = `${nNotes} 則`;
  $('#exShotsInfo').textContent = `${nShots} 張`;
  const any = (opt.notes && nNotes) || (opt.shots && nShots) || (opt.transcript && paras.length);
  $('#exDocx').disabled = $('#exPdf').disabled = !any;
}

async function run(fn) {
  const btns = $$('#dlgExport button');
  btns.forEach((b) => (b.disabled = true));
  try { await fn(); } catch (e) { toast('匯出失敗：' + e.message); } finally { btns.forEach((b) => (b.disabled = false)); readOpts(); }
}

function fileBase(v) { return `${safeName(v.title || v.ytId, 50)}_${stamp()}`; }

async function saveDocx() {
  const v = ctx.cur();
  await flush();
  const blocks = buildExportDoc(v, opt);
  const images = new Map();
  for (const b of blocks) {
    if (b.type !== 'img' || images.has(b.shotId)) continue;
    const blob = await shots.get(b.shotId);
    if (!blob) continue;
    const bmp = await createImageBitmap(blob);
    images.set(b.shotId, { bytes: new Uint8Array(await blob.arrayBuffer()), w: bmp.width, h: bmp.height, ext: blob.type === 'image/jpeg' ? 'jpeg' : 'png' });
    bmp.close();
  }
  const bytes = buildDocx(blocks, images);
  download(fileBase(v) + '.docx', new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
  $('#dlgExport').close();
  toast('已下載 Word 檔');
}

async function printPdf() {
  const v = ctx.cur();
  const blocks = buildExportDoc(v, opt);
  const urls = new Map();
  for (const b of blocks) if (b.type === 'img' && !urls.has(b.shotId)) urls.set(b.shotId, await shotUrl(b.shotId));
  const root = $('#printRoot');
  root.innerHTML = toPrintHtml(blocks, (id) => urls.get(id));
  await Promise.all([...root.querySelectorAll('img')].map((im) => im.decode().catch(() => {})));
  $('#dlgExport').close();
  const oldTitle = document.title;
  document.title = fileBase(v); // 「另存為 PDF」的預設檔名
  document.body.classList.add('printing');
  toast('在列印視窗的「目的地」選「另存為 PDF」');
  setTimeout(() => { window.print(); document.title = oldTitle; }, 50);
}
