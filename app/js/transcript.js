// 逐字稿（F2、F3）：顯示、講者、編輯、搜尋、產生（三步驟）、翻譯。
'use strict';
import { $, $$, html, setHtml, fmt, toast } from './util.js';
import { parseSubtitles, groupRaw } from './subtitles.js';
import { PART_LINES, chunk, buildOrganizePrompt, buildTranslatePrompt, parseOrganizeReply, parseTranslateReply, parseTranslateChapters } from './claude.js';
import { buildChapters, displayChapters, chapterIndexAt, authorInRange } from './chapters.js';
import { segIndexAt } from './model.js';
import { refreshZh, onSegMerged } from './article.js';
import * as player from './player.js';
import * as outdir from './outputdir.js';
import { initAsr, resetAsr } from './asr.js';
import { buildJob, parseResult, COMMAND } from './organizeJob.js';

const COLORS = { A: 'var(--A)', B: 'var(--B)', C: 'var(--C)', D: 'var(--D)' };
const ORDER = ['A', 'B', 'C', 'D', ''];
let ctx;
let lastIdx = -1;

export function initTranscript(c) {
  ctx = c;
  $('#segs').addEventListener('click', onSegClick);
  $('#segs').addEventListener('focusout', onSegBlur);
  $('#segs').addEventListener('keydown', (e) => {
    if (e.target.isContentEditable && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.target.blur(); }
    if (e.target.isContentEditable && e.key === 'Escape') { e.target.dataset.cancel = '1'; e.target.blur(); }
  });
  $('#spkBar').addEventListener('change', (e) => {
    const k = e.target.dataset.spk;
    if (!k) return;
    ctx.cur().speakers[k] = e.target.value.trim().slice(0, 20) || '講者 ' + k;
    ctx.touch(); render();
  });
  $('#viewGroup').addEventListener('click', (e) => {
    const v = e.target.dataset.view;
    if (!v || e.target.disabled) return;
    ctx.state.settings.view = v; ctx.save(); render();
  });
  $('#q').addEventListener('input', render);
  $('#chBar').addEventListener('click', onChapterClick);
  $('#bTranslate').addEventListener('click', openTranslate);
  initGenDialog();
  initTranslateDialog();
  setInterval(followPlayback, 300);
}

/* ---------- 顯示 ---------- */
export function render() {
  const v = ctx.cur();
  lastIdx = -1;
  const has = !!(v && v.segs.length);
  $('#trEmpty').hidden = !v || has;
  $('#trTools').hidden = !has;
  if (!v) { setHtml($('#segs'), html`<p class="hint pad">尚未選擇影片。</p>`); $('#spkBar').hidden = true; return; }
  if (!has) { setHtml($('#segs'), ''); $('#spkBar').hidden = true; return; }

  const translated = v.segs.some((s) => s.zh);
  let view = ctx.state.settings.view;
  if (!translated) view = 'o';
  $$('#viewGroup button').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.view === view));
    b.disabled = b.dataset.view !== 'o' && !translated;
    b.title = b.disabled ? '翻譯後才能使用' : '';
  });
  $('#bTranslate').textContent = translated ? '重新翻譯' : '翻譯成中文';

  const used = [...new Set(v.segs.map((s) => s.sp).filter(Boolean))].sort();
  $('#spkBar').hidden = !used.length;
  setHtml($('#spkBar'), [html`<span class="hint">講者：</span>`, used.map((k) => html`
    <span class="spk"><span class="chip" style="background:${COLORS[k] || '#666'}">${k}</span><input type="text" data-spk="${k}" value="${v.speakers?.[k] || '講者 ' + k}" aria-label="講者 ${k} 名稱"></span>`),
    html`<span class="hint">（點段落前的標籤可改講者）</span>`]);

  renderChapters(v, view);

  const q = $('#q').value.trim().toLowerCase();
  const mark = (text) => {
    if (!q) return text;
    const parts = [];
    let rest = text, low = rest.toLowerCase(), i;
    while ((i = low.indexOf(q)) >= 0) {
      parts.push(rest.slice(0, i), html`<mark>${rest.slice(i, i + q.length)}</mark>`);
      rest = rest.slice(i + q.length); low = rest.toLowerCase();
    }
    parts.push(rest);
    return parts;
  };
  let prev = null;
  setHtml($('#segs'), v.segs.map((s, i) => {
    if (q && !(s.text + ' ' + s.zh).toLowerCase().includes(q)) return '';
    const showChip = s.sp && (s.sp !== prev || q);
    prev = s.sp;
    const chip = s.sp ? html`<button class="chip ${showChip ? '' : 'dim'}" data-chip="${i}" style="background:${COLORS[s.sp] || '#666'}" title="點擊切換講者">${v.speakers?.[s.sp] || s.sp}</button>` : '';
    const o = view !== 'z' || !s.zh ? html`<div class="o">${chip}<span data-f="text" data-i="${i}">${mark(s.text)}</span></div>` : '';
    const z = s.zh && view !== 'o' ? html`<div class="z">${view === 'z' ? chip : ''}<span data-f="zh" data-i="${i}">${mark(s.zh)}</span></div>` : '';
    return html`<div class="seg ${s.para && i ? 'para' : ''}" data-i="${i}">
      <button class="ts" data-seek="${s.t}">${fmt(s.t)}</button>
      <div>${o}${z}
        <div class="tools">
          <button data-quote="${i}">引用到筆記</button>
          <button data-edit="${i}">修改文字</button>
          ${i ? html`<button data-merge="${i}">與上一段合併</button>` : ''}
        </div>
      </div>
    </div>`;
  }));
}

/* ---------- 章節（F13） ---------- */
let lastCh = -2;

function renderChapters(v, view) {
  lastCh = -2;
  const chs = displayChapters(v);
  $('#chBar').hidden = !chs.length;
  if (!chs.length) { setHtml($('#chBar'), ''); return; }
  const fromAuthor = !(v.chapters && v.chapters.length);
  setHtml($('#chBar'), html`
    <div class="h"><b>章節</b><span class="hint">${chs.length} 個 · 點一下從該處播放${fromAuthor ? ' · 影片作者訂的章節（交給 Claude 整理後會加上摘要）' : ''}</span></div>
    <div class="chcards">${chs.map((c, i) => {
      const zhT = view !== 'o' && c.zhTitle ? c.zhTitle : '';
      const title = view === 'z' && zhT ? zhT : c.title;
      const sum = view !== 'o' && c.zhSummary ? c.zhSummary : c.summary;
      return html`<button class="chcard" data-ch="${i}" title="${c.summary || c.title}">
        <span class="ct">${fmt(c.t)}</span>
        <span class="tt">${title}</span>
        ${view === 'bi' && zhT ? html`<span class="zt">${zhT}</span>` : ''}
        ${sum ? html`<span class="sm">${sum}</span>` : ''}
        ${fromAuthor ? '' : html`<span class="ren" role="button" data-ren="${i}" title="修改章節標題">✎ 改名</span>`}
      </button>`;
    })}</div>`);
}

function onChapterClick(e) {
  const v = ctx.cur();
  if (!v) return;
  const ren = e.target.closest('[data-ren]');
  if (ren) {
    e.stopPropagation();
    const c = v.chapters[Number(ren.dataset.ren)];
    const view = ctx.state.settings.view;
    const useZh = view === 'z' && c.zhTitle;
    const val = prompt('章節標題', useZh ? c.zhTitle : c.title);
    if (val == null || !val.trim()) return;
    if (useZh) c.zhTitle = val.trim().slice(0, 200); else c.title = val.trim().slice(0, 200);
    ctx.touch(); render();
    return;
  }
  const card = e.target.closest('[data-ch]');
  if (card) player.seek(displayChapters(v)[Number(card.dataset.ch)].t);
}

function followChapter(v, t) {
  const chs = displayChapters(v);
  if (!chs.length) return;
  const i = chapterIndexAt(chs, t);
  if (i === lastCh) return;
  $('#chBar .chcard.cur')?.classList.remove('cur');
  const el = $(`#chBar .chcard[data-ch="${i}"]`);
  if (el) {
    el.classList.add('cur');
    const box = el.parentElement;
    box.scrollLeft = el.offsetLeft - box.offsetLeft - 8;
  }
  lastCh = i;
}

function onSegClick(e) {
  const v = ctx.cur();
  const t = e.target.closest('button');
  if (!t || !v) return;
  if (t.dataset.seek) return player.seek(Number(t.dataset.seek));
  if (t.dataset.chip) {
    const s = v.segs[Number(t.dataset.chip)];
    s.sp = ORDER[(ORDER.indexOf(s.sp || '') + 1) % ORDER.length];
    if (s.sp && !v.speakers[s.sp]) v.speakers[s.sp] = '講者 ' + s.sp;
    ctx.touch(); return render();
  }
  if (t.dataset.quote) {
    const s = v.segs[Number(t.dataset.quote)];
    ctx.addNote(s.t, `「${s.text}」${s.zh ? '\n' + s.zh : ''}\n`);
    ctx.switchTab('nt');
    return;
  }
  if (t.dataset.edit) {
    const row = t.closest('.seg');
    const spans = $$('[data-f]', row);
    spans.forEach((el) => { el.textContent = v.segs[Number(el.dataset.i)][el.dataset.f]; el.contentEditable = 'true'; });
    spans[0]?.focus();
    return;
  }
  if (t.dataset.merge) {
    const i = Number(t.dataset.merge), a = v.segs[i - 1], b = v.segs[i];
    a.text = (a.text + ' ' + b.text).trim();
    a.zh = [a.zh, b.zh].filter(Boolean).join('');
    v.segs.splice(i, 1);
    if (v.article) onSegMerged(v.article.paras, i);
    ctx.touch(); render();
  }
}

function onSegBlur(e) {
  const el = e.target;
  if (el.contentEditable !== 'true') return;
  el.contentEditable = 'false';
  if (!el.dataset.cancel) {
    const s = ctx.cur().segs[Number(el.dataset.i)];
    const val = el.textContent.trim();
    if (val && s[el.dataset.f] !== val) { s[el.dataset.f] = val; ctx.touch(); }
  }
  setTimeout(() => { if (!$('#segs [contenteditable=true]')) render(); }, 30);
}

function followPlayback() {
  const v = ctx.cur();
  if (!v || !v.segs.length || !player.isReady()) return;
  followChapter(v, player.now());
  const i = segIndexAt(v.segs, player.now());
  if (i === lastIdx) return;
  $('#segs .seg.cur')?.classList.remove('cur');
  const el = $(`#segs .seg[data-i="${i}"]`);
  if (el) {
    el.classList.add('cur');
    if ($('#follow').checked && player.isPlaying() && !$('#segs [contenteditable=true]')) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  lastIdx = i;
}

/* ---------- 產生逐字稿：三步驟 ---------- */
let raw = [];
let collected = [];
let parts = [];
let pendingChapters = [];
let pollTimer = null;

function initGenDialog() {
  const dlg = $('#dlgGen');
  $$('[data-close]', dlg).forEach((b) => b.addEventListener('click', () => dlg.close()));
  $('#rawIn').addEventListener('input', updateRaw);
  $('#subFile').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) { toast('字幕檔太大（上限 5 MB）'); return; }
    $('#rawIn').value = await f.text();
    updateRaw();
  });
  $('#parts').addEventListener('click', async (e) => {
    const i = e.target.dataset.part;
    if (i == null) return;
    const n = Number(i);
    try {
      await navigator.clipboard.writeText(promptFor(n));
      e.target.textContent = `✓ 已複製第 ${n + 1} / ${parts.length} 份`;
      toast('已複製，請貼到 Claude 對話送出');
      setStep(3);
    } catch { toast('複製失敗，請允許瀏覽器使用剪貼簿'); }
  });
  $('#bAddPart').addEventListener('click', addPart);
  $('#bClaudeCode').addEventListener('click', startClaudeCode);
  // 瀏覽器內語音辨識（F7-b）：結果當成字幕放進步驟 1
  initAsr((srt) => {
    clearInterval(pollTimer); pollTimer = null;
    $('#rawIn').value = srt;
    updateRaw();
  }, () => ctx.cur()?.title || '');
  $('#bGenDone').addEventListener('click', () => {
    if ($('#jsonIn').value.trim() && !addPart()) return;
    if (!collected.length) { toast('還沒有加入 Claude 的回覆'); return; }
    commit(collected);
  });
  $('#bPickOut').addEventListener('click', async () => {
    try { await outdir.choose(); await refreshAuto(); } catch { /* 使用者取消 */ }
  });
  $('#bRegrant').addEventListener('click', async () => { await outdir.regrant(); await refreshAuto(); });
  dlg.addEventListener('close', () => { clearInterval(pollTimer); pollTimer = null; stopCc(); });
  $('#bRawOnly').addEventListener('click', () => {
    if (!raw.length) { toast('請先在步驟 1 貼上字幕'); return; }
    commit(groupRaw(raw));
  });
}

export function openGen() {
  const v = ctx.cur();
  if (!v) { toast('請先選擇影片'); return; }
  raw = []; collected = []; parts = []; pendingChapters = [];
  $('#rawIn').value = ''; $('#jsonIn').value = ''; $('#subFile').value = '';
  $('#rawInfo').textContent = ''; $('#jsonInfo').textContent = '';
  resetAsr();
  stopCc();
  $('#ccStatus').textContent = ''; $('#ccStatus').className = 'status';
  setHtml($('#parts'), html`<span class="hint">完成步驟 1 後，這裡會出現「複製提示詞」按鈕。</span>`);
  const url = `https://www.youtube.com/watch?v=${v.ytId}`;
  $('#ytOpen').href = url;
  $('#vidCode').textContent = v.ytId;
  setStep(1);
  $('#dlgGen').showModal();
  navigator.clipboard.writeText(url).then(
    () => { $('#copyState').textContent = '（影片網址已經幫你複製好了）'; },
    () => { $('#copyState').textContent = `（請先複製這個網址：${url}）`; },
  );
  refreshAuto();
}

/** 小程式資料夾的狀態與輪詢：每 3 秒找一次這部影片的字幕檔 */
async function refreshAuto() {
  clearInterval(pollTimer); pollTimer = null;
  const st = await outdir.status();
  $('#autoBox').hidden = st === 'unsupported';
  if (st === 'unsupported') { $('#manualBox').open = true; return; }
  const status = $('#autoStatus');
  status.className = 'status';
  $('#autoSetup').hidden = st === 'ready';
  $('#autoSteps').hidden = st !== 'ready';
  $('#bPickOut').hidden = st !== 'none';
  $('#bRegrant').hidden = st !== 'prompt';
  $('#setupHow').hidden = st !== 'none';
  if (st === 'none') { status.textContent = ''; return; }
  if (st === 'prompt') { status.textContent = `瀏覽器為了安全，要你再按一次「允許」才能讀取「${await outdir.folderName()}」資料夾。`; return; }
  status.textContent = '⏳ 正在等字幕…有字幕的影片幾秒鐘就好；沒有字幕要把語音轉成文字，時間大約和影片一樣長。';
  const check = async () => {
    const v = ctx.cur();
    if (!v || raw.length) return;
    try {
      const found = await outdir.findSubtitle(v.ytId);
      if (!found) return;
      clearInterval(pollTimer); pollTimer = null;
      $('#rawIn').value = found.srt;
      pendingChapters = found.chapters;
      updateRaw();
      $('#autoSteps').hidden = true;
      status.className = 'status ok';
      status.textContent = `✓ 字幕已經自動帶入${found.chapters.length ? `（含作者章節 ${found.chapters.length} 個）` : ''}。請往下做步驟 2。`;
    } catch (e) {
      status.textContent = '讀取字幕資料夾失敗：' + e.message;
    }
  };
  await check();
  if (!raw.length) pollTimer = setInterval(check, 3000);
}

function setStep(n) {
  [1, 2, 3].forEach((k) => {
    const cls = k < n ? 'done' : k === n ? 'now' : '';
    $('#step' + k).className = 'step ' + cls;
    $('#st' + k).className = cls;
    $('#st' + k).textContent = (k < n ? '✓ ' : k === n ? '● ' : '○ ') + ['', '步驟 1 取得字幕', '步驟 2 交給 Claude 整理', '步驟 3 貼回結果'][k];
  });
}

function updateRaw() {
  raw = parseSubtitles($('#rawIn').value);
  const typed = $('#rawIn').value.trim();
  $('#rawInfo').textContent = raw.length ? `✓ 辨識到 ${raw.length} 行，長度約 ${fmt(raw[raw.length - 1].t)}` : typed ? '沒有辨識到時間。請確認複製的內容有包含「0:00」這類時間。' : '';
  if (!raw.length) { setStep(1); return; }
  parts = chunk(raw, PART_LINES);
  setHtml($('#parts'), parts.map((p, i) => html`<button class="primary" data-part="${i}">複製提示詞${parts.length > 1 ? `（第 ${i + 1} / ${parts.length} 份，${fmt(p[0].t)} 起）` : ''}</button>`));
  $('#ccBox').hidden = !outdir.supported();
  setStep(2);
}

const authorNow = () => (pendingChapters.length ? pendingChapters : (ctx.cur()?.authorChapters || []));

/** 第 n 份的整理提示詞（複製提示詞與 Claude Code 整理共用） */
function promptFor(n) {
  const prev = n > 0 ? parts[n - 1].slice(-4).map((l) => l.text).join(' ') : '';
  const from = n > 0 ? parts[n][0].t : 0;
  const to = parts[n + 1] ? parts[n + 1][0].t : null;
  return buildOrganizePrompt(parts[n], prev, authorInRange(authorNow(), from, to), n > 0);
}

/* ---------- F15 用 Claude Code 整理 ---------- */
let ccTimer = null;
function stopCc() { clearInterval(ccTimer); ccTimer = null; }

function ccSay(text, cls = '') {
  const el = $('#ccStatus');
  el.className = 'status' + (cls ? ' ' + cls : '');
  el.textContent = text;
}

async function startClaudeCode() {
  const v = ctx.cur();
  if (!v || !raw.length) { toast('請先在步驟 1 取得字幕'); return; }
  const st = await outdir.status();
  if (st === 'none') { ccSay('請先在步驟 1 按「選擇字幕資料夾」，選 transcriber > output，再按一次這個按鈕。', 'err'); return; }
  stopCc();
  try {
    const job = buildJob({
      ytId: v.ytId,
      title: v.title,
      authorChapters: authorNow(),
      parts: parts.map((p, i) => ({ prompt: promptFor(i), from: p[0].t, to: p[p.length - 1].t })),
    });
    const since = await outdir.writeJob(v.ytId, JSON.stringify(job));
    let copied = true;
    try { await navigator.clipboard.writeText(COMMAND); } catch { copied = false; }
    ccSay(`✓ 已把 ${parts.length} 份整理工作交給 Claude Code。請到 Claude Code（開在「影片教學工具」資料夾）${copied ? '按 Ctrl+V 貼上 ' + COMMAND + ' ' : `輸入 ${COMMAND} `}送出。⏳ 等 Claude Code 整理中…完成後會自動帶入，這個視窗不要關。`);
    const ytId = v.ytId;
    const check = async () => {
      if (ctx.cur()?.ytId !== ytId) { stopCc(); return; }
      let text;
      try { text = await outdir.findResult(ytId, since); } catch (e) { stopCc(); ccSay('讀取整理結果失敗：' + e.message, 'err'); return; }
      if (!text) return;
      stopCc();
      try {
        const { segs } = parseResult(text, ytId);
        ccSay(`✓ 整理完成：${segs.length} 段`, 'ok');
        commit(segs);
      } catch (e) {
        ccSay('整理結果有問題，沒有匯入：' + e.message + '。可以請 Claude Code 再做一次，或改用上面的「複製提示詞」。', 'err');
      }
    };
    ccTimer = setInterval(check, 3000);
  } catch (e) {
    ccSay(e.message, 'err');
  }
}

function addPart() {
  try {
    const segs = parseOrganizeReply($('#jsonIn').value);
    collected.push(...segs);
    $('#jsonIn').value = '';
    $('#jsonInfo').textContent = `已加入 ${collected.length} 段。${parts.length > 1 ? '全部份數加入後' : ''}按「完成」。`;
    return true;
  } catch (e) {
    $('#jsonInfo').textContent = e.message;
    toast(e.message);
    return false;
  }
}

function commit(segs) {
  const v = ctx.cur();
  segs.sort((a, b) => a.t - b.t);
  if (segs.length) segs[0].para = true;
  if (v.segs.length && !confirm(v.article ? '取代這部影片原本的逐字稿？「整篇文章」裡的編輯也會一起清除。（筆記與截圖不受影響）' : '取代這部影片原本的逐字稿？（筆記與截圖不受影響）')) return;
  v.article = null;
  if (pendingChapters.length) v.authorChapters = pendingChapters;
  v.chapters = buildChapters(segs, v.authorChapters || []);
  for (const s of segs) delete s.ch;
  for (const c of v.chapters) { const i = segs.findIndex((s) => s.t >= c.t - 0.3); if (i >= 0) segs[i].para = true; }
  v.segs = segs;
  v.mode = 'transcript';
  for (const k of new Set(segs.map((s) => s.sp))) if (k && !v.speakers[k]) v.speakers[k] = '講者 ' + k;
  ctx.touch();
  $('#dlgGen').close();
  ctx.renderAll();
  ctx.switchTab('tr');
  toast(`已匯入 ${segs.length} 段逐字稿`);
}

/* ---------- 翻譯 ---------- */
const TR_SEGS = 80;
let trParts = [];
let trMap = new Map();
let trChMap = new Map();

function initTranslateDialog() {
  const dlg = $('#dlgTr');
  $$('[data-close]', dlg).forEach((b) => b.addEventListener('click', () => dlg.close()));
  $('#trParts').addEventListener('click', async (e) => {
    const i = e.target.dataset.part;
    if (i == null) return;
    const n = Number(i);
    try {
      const chs = n === 0 ? (ctx.cur().chapters || []) : [];
      await navigator.clipboard.writeText(buildTranslatePrompt(trParts[n], n * TR_SEGS, ctx.state.settings.lang, chs));
      e.target.textContent = `✓ 已複製第 ${n + 1} / ${trParts.length} 份`;
      toast('已複製，請貼到 Claude 對話送出');
    } catch { toast('複製失敗，請允許瀏覽器使用剪貼簿'); }
  });
  $('#bTrAdd').addEventListener('click', addTr);
  $('#bTrDone').addEventListener('click', () => {
    if ($('#trIn').value.trim() && !addTr()) return;
    if (!trMap.size) { toast('還沒有加入翻譯'); return; }
    const v = ctx.cur();
    trMap.forEach((zh, i) => { if (v.segs[i]) v.segs[i].zh = zh; });
    trChMap.forEach((c, k) => { const ch = v.chapters?.[k]; if (ch) { ch.zhTitle = c.title; ch.zhSummary = c.summary; } });
    if (v.article) refreshZh(v.article.paras, v.segs);
    ctx.state.settings.view = 'bi';
    ctx.touch(); ctx.save();
    $('#dlgTr').close();
    render();
    toast(`已加入 ${trMap.size} 段翻譯`);
  });
}

function openTranslate() {
  const v = ctx.cur();
  if (!v || !v.segs.length) return;
  trParts = chunk(v.segs, TR_SEGS);
  trMap = new Map();
  trChMap = new Map();
  $('#trIn').value = ''; $('#trInfo').textContent = '';
  setHtml($('#trParts'), trParts.map((p, i) => html`<button class="primary" data-part="${i}">複製翻譯提示詞${trParts.length > 1 ? `（第 ${i + 1} / ${trParts.length} 份）` : ''}</button>`));
  $('#dlgTr').showModal();
}

function addTr() {
  try {
    parseTranslateReply($('#trIn').value).forEach((zh, i) => trMap.set(i, zh));
    parseTranslateChapters($('#trIn').value).forEach((c, k) => trChMap.set(k, c));
    $('#trIn').value = '';
    $('#trInfo').textContent = `已加入 ${trMap.size} / ${ctx.cur().segs.length} 段。`;
    return true;
  } catch (e) {
    $('#trInfo').textContent = e.message;
    return false;
  }
}
