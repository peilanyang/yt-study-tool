// 匯出 Word / PDF（F9）共用的文件內容：先產生「區塊」清單，再分別轉成 .docx 或列印頁。純函式。
'use strict';
import { getParas, chapterSlots } from './article.js';
import { displayChapters } from './chapters.js';
import { runs } from './richtext.js';
import { fmt as fmtTime, esc } from './util.js';

/**
 * 區塊：{ type: 'h1'|'h2'|'h3'|'p', runs, style? } 或 { type: 'img', shotId, alt }
 * run：{ text, b?, i?, u?, c?: 'r'|'b'|'gray'|'green', link? }
 */

export const ytLink = (ytId, t) => `https://www.youtube.com/watch?v=${ytId}${t != null ? `&t=${Math.floor(t)}s` : ''}`;

/** 帶格式的文字 → run 清單 */
function richRuns(text, fmt, extra = {}) {
  return runs(text, fmt).map((r) => ({ text: r.text, ...(r.u ? { u: true } : {}), ...(r.c ? { c: r.c } : {}), ...extra }));
}

/**
 * @param {object} v 影片
 * @param {{notes:boolean, shots:boolean, transcript:boolean, lang:'bi'|'o'|'z'}} opt
 * @param {Date} [now]
 */
export function buildExportDoc(v, opt, now = new Date()) {
  const blocks = [];
  const url = ytLink(v.ytId);
  const time = (t) => ({ text: fmtTime(t), link: ytLink(v.ytId, t), b: true });
  blocks.push({ type: 'h1', runs: [{ text: v.title || v.ytId }] });
  const d = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  blocks.push({ type: 'p', runs: [{ text: '影片：' }, { text: url, link: url }, { text: `　匯出日期：${d}`, c: 'gray' }] });

  const notes = (v.notes || []).filter((n) => (opt.notes && n.text.trim()) || (opt.shots && n.shotId));
  if (notes.length) {
    blocks.push({ type: 'h2', runs: [{ text: opt.notes ? '筆記' : '截圖' }] });
    for (const n of notes) {
      const head = n.t != null ? [time(n.t), { text: '　' }] : [];
      if (opt.notes && n.text.trim()) blocks.push({ type: 'p', runs: [...head, ...richRuns(n.text, n.fmt)] });
      else if (head.length) blocks.push({ type: 'p', runs: [time(n.t)] });
      if (opt.shots && n.shotId) blocks.push({ type: 'img', shotId: n.shotId, alt: n.t != null ? `${fmtTime(n.t)} 的截圖` : '截圖' });
    }
  }

  if (opt.transcript && v.segs && v.segs.length) {
    const paras = getParas(v);
    const translated = paras.some((p) => p.zh);
    const lang = translated ? opt.lang : 'o';
    const chs = displayChapters(v);
    const slots = chapterSlots(paras, chs);
    blocks.push({ type: 'h2', runs: [{ text: v.article ? '逐字稿（整篇文章）' : '逐字稿' }] });
    paras.forEach((p, i) => {
      for (const c of slots.get(i) || []) {
        const title = lang === 'z' && c.zhTitle ? c.zhTitle : c.title;
        blocks.push({ type: 'h3', runs: [time(c.t), { text: '　' + title }] });
        if (lang === 'bi' && c.zhTitle) blocks.push({ type: 'p', runs: [{ text: c.zhTitle, c: 'gray' }] });
        const sum = lang !== 'o' && c.zhSummary ? c.zhSummary : c.summary;
        if (sum) blocks.push({ type: 'p', runs: [{ text: sum, i: true, c: 'gray' }] });
      }
      if (p.kind === 'mine') {
        blocks.push({ type: 'p', style: 'mine', runs: [{ text: '我的補充：', b: true, c: 'green' }, ...richRuns(p.text, p.fmt)] });
        return;
      }
      const who = p.sp ? [{ text: `${v.speakers?.[p.sp] || p.sp}：`, b: true }] : [];
      const head = [time(p.t), { text: '　' }, ...who];
      const showO = lang !== 'z' || !p.zh;
      const showZh = lang !== 'o' && p.zh;
      if (showO) blocks.push({ type: 'p', runs: [...head, ...richRuns(p.text, p.fmt)] });
      if (showZh) blocks.push({ type: 'p', style: showO ? 'zh' : '', runs: [...(showO ? [] : head), ...richRuns(p.zh, p.zhFmt, showO ? { c: 'gray' } : {})] });
    });
  }
  return blocks;
}

const CSS_COLOR = { r: '#dc2626', b: '#2563eb', gray: '#5f656b', green: '#15803d' };

/**
 * 區塊 → 列印頁 HTML（文字一律跳脫，資安規範 3.2）。圖片以 imgSrc(shotId) 取得網址。
 */
export function toPrintHtml(blocks, imgSrc) {
  const run = (r) => {
    const st = [r.u ? 'text-decoration:underline' : '', r.c && r.c !== 'gray' && r.u ? `text-decoration-color:${CSS_COLOR[r.c]}` : '',
      r.c ? `color:${CSS_COLOR[r.c]}` : '', r.b ? 'font-weight:700' : '', r.i ? 'font-style:italic' : ''].filter(Boolean).join(';');
    const body = esc(r.text).replace(/\n/g, '<br>');
    const inner = st ? `<span style="${st}">${body}</span>` : body;
    return r.link && /^https:\/\//.test(r.link) ? `<a href="${esc(r.link)}">${inner}</a>` : inner;
  };
  return blocks.map((b) => {
    if (b.type === 'img') {
      const src = imgSrc(b.shotId);
      return src ? `<figure><img src="${esc(src)}" alt="${esc(b.alt || '')}"></figure>` : '';
    }
    const tag = { h1: 'h1', h2: 'h2', h3: 'h3' }[b.type] || 'p';
    const cls = b.style ? ` class="${b.style === 'mine' ? 'mine' : 'zh'}"` : '';
    return `<${tag}${cls}>${b.runs.map(run).join('')}</${tag}>`;
  }).join('\n');
}

/** 檔名用的日期 */
export function stamp(now = new Date()) {
  return `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
}
