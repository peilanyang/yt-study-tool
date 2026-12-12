// F15 用 Claude Code 自動整理：工作檔與結果檔（純函式，瀏覽器與 scripts/organize_job.mjs 共用）。
// 工具把每一份提示詞寫成工作檔，Claude Code 逐份整理後寫回結果檔，工具再驗證一次才匯入（資安規範 3.10）。
'use strict';
import { extractJsonArray, parseOrganizeReply } from './claude.js';
import { parseChapters } from './subtitles.js';

export const JOB_KIND = 'yt-study-organize-job';
export const RESULT_KIND = 'yt-study-organize-result';
export const VERSION = 1;
export const COMMAND = '/organize';
/** 回覆最後一段的時間，至少要做到這一份最後一行前幾秒（段落最長約 60 秒） */
export const TAIL_SEC = 90;

const ID = /^[A-Za-z0-9_-]{11}$/;
export const validId = (id) => ID.test(String(id || ''));

function needId(ytId) {
  if (!validId(ytId)) throw new Error('影片 ID 格式不對');
  return ytId;
}
export const jobName = (ytId) => `${needId(ytId)}.organize-job.json`;
export const resultName = (ytId) => `${needId(ytId)}.organized.json`;

/**
 * 組工作檔。
 * @param {{ytId:string, title?:string, parts:{prompt:string, from:number, to:number}[], authorChapters?:{t:number,title:string}[], created?:string}} o
 */
export function buildJob({ ytId, title = '', parts, authorChapters = [], created = new Date().toISOString() }) {
  needId(ytId);
  if (!parts?.length) throw new Error('還沒有字幕');
  return {
    kind: JOB_KIND,
    version: VERSION,
    ytId,
    title: String(title).slice(0, 300),
    created,
    authorChapters: authorChapters.map((c) => ({ t: c.t, title: c.title })),
    // 第一份從 0 秒算起：影片開頭到第一行字幕之間沒有內容，Claude 可能把第一段標成 0
    parts: parts.map((p, i) => ({ n: i + 1, from: i === 0 ? 0 : Math.round(p.from), to: Math.round(p.to), prompt: p.prompt })),
  };
}

/** 讀工作檔（Claude Code 端用）；格式不對就丟出錯誤 */
export function parseJob(text) {
  let job;
  try { job = JSON.parse(text); } catch { throw new Error('工作檔不是 JSON'); }
  if (!job || job.kind !== JOB_KIND) throw new Error('不是整理工作檔');
  if (job.version !== VERSION) throw new Error(`工作檔版本 ${job.version} 不支援，請更新專案`);
  needId(job.ytId);
  if (!Array.isArray(job.parts) || !job.parts.length) throw new Error('工作檔沒有任何一份提示詞');
  job.parts.forEach((p, i) => {
    if (!p || p.n !== i + 1 || typeof p.prompt !== 'string' || !Number.isFinite(p.from) || !Number.isFinite(p.to)) {
      throw new Error(`工作檔第 ${i + 1} 份格式不對`);
    }
  });
  return job;
}

/**
 * 檢查一份 Claude 的回覆：能解析、有段落、時間在這一份範圍內、有做到結尾。
 * @returns {object[]} 回覆裡的原始 JSON 陣列（工具匯入時會再解析一次）
 */
export function checkPartReply(text, part) {
  const segs = parseOrganizeReply(text);
  if (!segs.length) throw new Error('回覆裡沒有任何段落');
  const bad = segs.filter((s) => s.t < part.from - 5 || s.t > part.to + 5).length;
  if (bad) throw new Error(`有 ${bad} 段的時間不在這一份的範圍（${part.from}–${part.to} 秒），請照字幕每行開頭的秒數填 t`);
  const last = Math.max(...segs.map((s) => s.t));
  if (part.to - last > TAIL_SEC) throw new Error(`最後一段在 ${last} 秒，但這一份字幕到 ${part.to} 秒，後面的內容漏掉了`);
  return extractJsonArray(text);
}

/** 組結果檔；replies 是每一份通過 checkPartReply 的陣列 */
export function buildResult(job, replies, created = new Date().toISOString()) {
  if (replies.length !== job.parts.length) throw new Error(`還有 ${job.parts.length - replies.length} 份沒做完`);
  return { kind: RESULT_KIND, version: VERSION, ytId: job.ytId, created, authorChapters: job.authorChapters || [], parts: replies };
}

/**
 * 工具讀結果檔：驗證後回傳逐字稿段落（與手動「加入這一份」相同的解析）。
 * @returns {{segs:object[], authorChapters:{t:number,title:string}[]}}
 */
export function parseResult(text, ytId) {
  let r;
  try { r = JSON.parse(text); } catch { throw new Error('結果檔不是 JSON'); }
  if (!r || r.kind !== RESULT_KIND || r.version !== VERSION) throw new Error('不是整理結果檔');
  if (r.ytId !== ytId) throw new Error('結果檔不是這部影片的');
  if (!Array.isArray(r.parts) || !r.parts.length) throw new Error('結果檔沒有內容');
  const segs = r.parts.flatMap((p, i) => {
    if (!Array.isArray(p)) throw new Error(`結果檔第 ${i + 1} 份格式不對`);
    return parseOrganizeReply(JSON.stringify(p));
  });
  if (!segs.length) throw new Error('結果檔沒有任何段落');
  return { segs, authorChapters: parseChapters(JSON.stringify(r.authorChapters || [])) };
}
