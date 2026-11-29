// 整篇文章（F12）：段落產生、編輯操作、復原 / 重做。純函式，不碰瀏覽器 API，方便測試。
// 編輯結果另存在 v.article，原始逐字稿 v.segs 不動；v.article 為 null 表示尚未編輯。
'use strict';
import { normFmt, sameFmt, adjustFmt, sliceFmt, concatFmt, trimRich } from './richtext.js';
import { uid } from './util.js';

const CJK = /[⺀-鿿　-〿＀-￯]/;

/** 接兩段文字：中日文之間不加空白，其他加一個空白 */
export function joinText(a, b) {
  a = String(a || '').trim();
  b = String(b || '').trim();
  if (!a || !b) return a || b;
  return CJK.test(a.slice(-1)) || CJK.test(b[0]) ? a + b : a + ' ' + b;
}

/**
 * 從逐字稿產生文章段落：遇到 para 標記或換講者就開新段。
 * @returns {{id:string, kind:'tr'|'mine', t:number, sp:string, text:string, zh:string, zhStale:boolean, src:number[]}[]}
 */
export function buildParas(segs) {
  const out = [];
  let cur = null;
  (segs || []).forEach((s, i) => {
    const sp = s.sp || '';
    if (!cur || s.para || sp !== cur.sp) {
      cur = { id: 'p' + i, kind: 'tr', t: s.t, sp, text: s.text, zh: s.zh || '', zhStale: false, src: [i] };
      out.push(cur);
    } else {
      cur.text = joinText(cur.text, s.text);
      cur.zh = joinText(cur.zh, s.zh || '');
      cur.src.push(i);
    }
  });
  return out;
}

/** 目前要顯示的段落：有編輯就用編輯版，否則由逐字稿產生 */
export function getParas(v) {
  return v.article && Array.isArray(v.article.paras) ? v.article.paras : buildParas(v.segs);
}

/** 第一次編輯前呼叫：把段落另存一份到 v.article */
export function ensureArticle(v) {
  if (!v.article) v.article = { paras: buildParas(v.segs), updatedAt: Date.now() };
  return v.article.paras;
}

const find = (paras, id) => paras.findIndex((p) => p.id === id);

/** 修改文字。改了原文且有翻譯 → 翻譯標示「原文已修改」。回傳是否有變更。 */
export function setText(paras, id, field, value, fmt) {
  const p = paras[find(paras, id)];
  if (!p || (field !== 'text' && field !== 'zh')) return false;
  const fk = field === 'text' ? 'fmt' : 'zhFmt';
  const raw = String(value || '').slice(0, 20000);
  const r = trimRich(raw, fmt === undefined ? adjustFmt(p[field], raw, p[fk]) : fmt);
  value = r.text;
  if (!value) return false;
  const textChanged = p[field] !== value;
  if (!textChanged && sameFmt(p[fk] || [], r.fmt)) return false;
  p[field] = value;
  p[fk] = r.fmt;
  if (textChanged && field === 'text' && p.zh) p.zhStale = true;
  if (textChanged && field === 'zh') p.zhStale = false;
  return true;
}

/** 刪除段落（至少保留一段） */
export function removePara(paras, id) {
  const i = find(paras, id);
  if (i < 0 || paras.length <= 1) return false;
  paras.splice(i, 1);
  return true;
}

/** 與下一段合併 */
export function mergeNext(paras, id) {
  const i = find(paras, id);
  if (i < 0 || i >= paras.length - 1) return false;
  const a = paras[i], b = paras[i + 1];
  const text = joinText(a.text, b.text), zh = joinText(a.zh, b.zh);
  a.fmt = concatFmt(a.text.trim() ? a.fmt : [], text.length - b.text.trim().length, b.fmt);
  a.zhFmt = concatFmt(a.zh.trim() ? a.zhFmt : [], zh.length - String(b.zh || '').trim().length, b.zhFmt);
  a.text = text;
  a.zh = zh;
  a.zhStale = a.zhStale || b.zhStale || (!!a.zh !== !!b.zh);
  a.src = [...(a.src || []), ...(b.src || [])];
  paras.splice(i + 1, 1);
  return true;
}

/**
 * 從第 offset 個字切成兩段。新段的時間依字數比例估算（介於本段與下一段之間）。
 * 有翻譯時兩段都標示「原文已修改」。回傳新段 id，不能切回 null。
 */
export function splitPara(paras, id, offset) {
  const i = find(paras, id);
  if (i < 0) return null;
  const a = paras[i];
  const L = trimRich(a.text.slice(0, offset), sliceFmt(a.fmt, 0, offset));
  const R = trimRich(a.text.slice(offset), sliceFmt(a.fmt, offset, a.text.length));
  const left = L.text, right = R.text;
  if (!left || !right) return null;
  const next = paras.slice(i + 1).find((p) => p.kind === 'tr');
  const end = next ? next.t : a.t;
  const t = Math.round((a.t + (end - a.t) * (offset / a.text.length)) * 10) / 10;
  const hadZh = !!a.zh;
  a.text = left;
  a.fmt = L.fmt;
  a.zhStale = hadZh;
  a.src = a.src || [];
  const b = { id: uid(), kind: a.kind, t, sp: a.sp, text: right, fmt: R.fmt, zh: '', zhFmt: [], zhStale: hadZh, src: [] };
  paras.splice(i + 1, 0, b);
  return b.id;
}

/** 在 afterId 之後插入「我的補充」段落（afterId 為 null 時插在最前面）。回傳新段 id。 */
export function insertMine(paras, afterId, text = '') {
  const i = afterId == null ? -1 : find(paras, afterId);
  const prev = paras[i];
  const p = { id: uid(), kind: 'mine', t: prev ? prev.t : 0, sp: '', text: String(text), zh: '', zhStale: false, src: [] };
  paras.splice(i + 1, 0, p);
  return p.id;
}

/** 貼上單段翻譯 */
export function setZh(paras, id, zh) {
  const p = paras[find(paras, id)];
  zh = String(zh || '').trim().slice(0, 20000);
  if (!p || !zh) return false;
  p.zh = zh;
  p.zhFmt = [];
  p.zhStale = false;
  return true;
}

/** 整份逐字稿重新翻譯後：沒改過原文的段落，翻譯跟著更新 */
export function refreshZh(paras, segs) {
  for (const p of paras) {
    if (p.kind !== 'tr' || p.zhStale || !p.src || !p.src.length) continue;
    const zh = p.src.map((i) => segs[i]?.zh || '').reduce(joinText, '');
    if (zh && zh !== p.zh) { p.zh = zh; p.zhFmt = []; }
  }
}

/** 逐字稿第 i 段併入第 i-1 段後，修正文章段落記錄的來源索引 */
export function onSegMerged(paras, i) {
  for (const p of paras) if (p.src) p.src = [...new Set(p.src.map((x) => (x >= i ? x - 1 : x)))];
}

/** 每章的小標題放在哪一段前面：回傳 Map(段落索引 → 章節陣列) */
export function chapterSlots(paras, chapters) {
  const map = new Map();
  const chs = [...(chapters || [])].sort((a, b) => a.t - b.t);
  let ci = 0;
  paras.forEach((p, i) => {
    if (p.kind !== 'tr') return;
    while (ci < chs.length && chs[ci].t <= p.t + 0.3) {
      if (!map.has(i)) map.set(i, []);
      map.get(i).push(chs[ci++]);
    }
  });
  return map;
}

/** 目前播放時間對應的段落索引（只看逐字稿段落），沒有回 -1 */
export function paraIndexAt(paras, t) {
  let ans = -1;
  paras.forEach((p, i) => { if (p.kind === 'tr' && p.t <= t + 0.3) ans = i; });
  return ans;
}

/** 單段重新翻譯的提示詞 */
export function buildParaTranslatePrompt(text, lang = '繁體中文（台灣用語）') {
  return `請把下面這段文字翻譯成通順自然的${lang}。保留專有名詞與軟體選單的原文（可在後面加括號說明），不要摘要、不要省略。只回覆翻譯後的文字，不要加任何說明、引號或程式碼區塊標記。

${text}`;
}

/** 清理 Claude 回覆的單段翻譯 */
export function cleanParaReply(txt) {
  let s = String(txt || '').replace(/```[a-z]*\n?/gi, '').trim();
  if (s.includes('只回覆翻譯後的文字')) throw new Error('你貼上的是「提示詞」，不是 Claude 的回覆。請先貼到 Claude 對話送出，再把回覆複製回來。');
  s = s.replace(/^[「"']+|[」"']+$/g, '').trim();
  if (!s) throw new Error('沒有內容');
  return s.slice(0, 20000);
}

/**
 * 複製全文用的純文字。
 * @param {'o'|'bi'|'z'} view
 */
export function toPlainText(paras, chapters, speakers = {}, view = 'o', fmt = (t) => String(t)) {
  const slots = chapterSlots(paras, chapters);
  let s = '';
  paras.forEach((p, i) => {
    for (const c of slots.get(i) || []) {
      const title = view === 'z' && c.zhTitle ? c.zhTitle : c.title;
      const sum = view !== 'o' && c.zhSummary ? c.zhSummary : c.summary;
      s += `## ${fmt(c.t)} ${title}\n${sum ? sum + '\n' : ''}\n`;
    }
    if (p.kind === 'mine') { s += `（我的補充）${p.text}\n\n`; return; }
    const who = p.sp ? `${speakers[p.sp] || p.sp}：` : '';
    const zh = p.zh && view !== 'o' ? p.zh : '';
    const main = view === 'z' && zh ? zh : p.text;
    s += `[${fmt(p.t)}] ${who}${main}\n${view === 'bi' && zh ? zh + '\n' : ''}\n`;
  });
  return s.trim() + '\n';
}

/** 讀入資料時檢查 v.article：只保留已知欄位（資安規範 3.4） */
export function normalizeArticle(a) {
  if (!a || typeof a !== 'object' || !Array.isArray(a.paras) || !a.paras.length) return null;
  const paras = a.paras
    .filter((p) => p && typeof p.text === 'string')
    .slice(0, 20000)
    .map((p) => ({
      id: String(p.id || uid()).slice(0, 40),
      kind: p.kind === 'mine' ? 'mine' : 'tr',
      t: Math.max(0, Number(p.t) || 0),
      sp: /^[A-D]$/.test(String(p.sp || '')) ? p.sp : '',
      text: p.text.slice(0, 20000),
      fmt: normFmt(p.fmt, Math.min(p.text.length, 20000)),
      zh: String(p.zh || '').slice(0, 20000),
      zhFmt: normFmt(p.zhFmt, Math.min(String(p.zh || '').length, 20000)),
      zhStale: p.zhStale === true,
      src: Array.isArray(p.src) ? p.src.filter(Number.isInteger).slice(0, 5000) : [],
    }));
  return paras.length ? { paras, updatedAt: Number(a.updatedAt) || Date.now() } : null;
}

/** 復原 / 重做：存快照（JSON 字串）。null 代表「未編輯（原始逐字稿）」。 */
export class History {
  constructor(limit = 50) { this.limit = limit; this.undoStack = []; this.redoStack = []; }
  /** 變更前呼叫，傳入變更前的快照 */
  push(snap) {
    this.undoStack.push(snap);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
  }
  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }
  /** 傳入目前快照，回傳要回到的快照；不能復原回 undefined */
  undo(current) {
    if (!this.undoStack.length) return undefined;
    this.redoStack.push(current);
    return this.undoStack.pop();
  }
  redo(current) {
    if (!this.redoStack.length) return undefined;
    this.undoStack.push(current);
    return this.redoStack.pop();
  }
  clear() { this.undoStack = []; this.redoStack = []; }
}
