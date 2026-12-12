// F15 用 Claude Code 自動整理：給 /organize 指令用的小工具（Node 執行，不需安裝套件）。
//
//   node scripts/organize_job.mjs list            列出 transcriber/output 裡還沒整理的工作
//   node scripts/organize_job.mjs start <影片ID>   把每一份提示詞拆成檔案，放進工作資料夾
//   node scripts/organize_job.mjs check <影片ID> <N>  檢查第 N 份回覆（part-N.reply.json）
//   node scripts/organize_job.mjs finish <影片ID>  全部通過後寫出結果檔，工具會自動帶入
//
// 只讀寫 transcriber/output（資安規範 3.10）。
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJob, checkPartReply, buildResult, jobName, resultName, validId } from '../app/js/organizeJob.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const OUTPUT = join(ROOT, 'transcriber', 'output');
const WORK = '.organize-work';

export const workDir = (out, ytId) => join(out, WORK, ytId);
const promptFile = (out, ytId, n) => join(workDir(out, ytId), `part-${n}.prompt.txt`);
const replyFile = (out, ytId, n) => join(workDir(out, ytId), `part-${n}.reply.json`);
const show = (p) => relative(ROOT, p).replaceAll('\\', '/');

function readJob(out, ytId) {
  if (!validId(ytId)) throw new Error('請給 11 碼的影片 ID');
  const f = join(out, jobName(ytId));
  if (!existsSync(f)) throw new Error(`找不到 ${show(f)}，請先在工具按「用 Claude Code 整理」`);
  return parseJob(readFileSync(f, 'utf8'));
}

/** 還沒整理（沒有結果檔，或結果檔比工作檔舊）的工作，最新的在前 */
export function listJobs(out = OUTPUT) {
  if (!existsSync(out)) return [];
  const jobs = [];
  for (const name of readdirSync(out)) {
    if (!name.endsWith('.organize-job.json')) continue;
    const ytId = name.slice(0, -'.organize-job.json'.length);
    if (!validId(ytId)) continue;
    const mtime = statSync(join(out, name)).mtimeMs;
    const res = join(out, resultName(ytId));
    const done = existsSync(res) && statSync(res).mtimeMs >= mtime;
    let job;
    try { job = parseJob(readFileSync(join(out, name), 'utf8')); } catch { continue; }
    jobs.push({ ytId, title: job.title, parts: job.parts.length, done, mtime });
  }
  return jobs.sort((a, b) => b.mtime - a.mtime);
}

export function start(out, ytId) {
  const job = readJob(out, ytId);
  rmSync(workDir(out, ytId), { recursive: true, force: true });
  mkdirSync(workDir(out, ytId), { recursive: true });
  for (const p of job.parts) writeFileSync(promptFile(out, ytId, p.n), p.prompt, 'utf8');
  return job;
}

export function check(out, ytId, n) {
  const job = readJob(out, ytId);
  const part = job.parts[n - 1];
  if (!part) throw new Error(`這部影片只有 ${job.parts.length} 份`);
  const f = replyFile(out, ytId, n);
  if (!existsSync(f)) throw new Error(`找不到 ${show(f)}`);
  return checkPartReply(readFileSync(f, 'utf8'), part).length;
}

export function finish(out, ytId) {
  const job = readJob(out, ytId);
  const replies = job.parts.map((p) => {
    const f = replyFile(out, ytId, p.n);
    if (!existsSync(f)) throw new Error(`第 ${p.n} 份還沒做`);
    try { return checkPartReply(readFileSync(f, 'utf8'), p); } catch (e) { throw new Error(`第 ${p.n} 份：${e.message}`); }
  });
  writeFileSync(join(out, resultName(ytId)), JSON.stringify(buildResult(job, replies)), 'utf8');
  rmSync(workDir(out, ytId), { recursive: true, force: true });
  return replies.reduce((a, r) => a + r.length, 0);
}

function main([cmd, ytId, n]) {
  const out = OUTPUT;
  if (cmd === 'list') {
    const pending = listJobs(out).filter((j) => !j.done);
    if (!pending.length) { console.log('沒有待整理的工作。請先在工具的步驟 2 按「用 Claude Code 整理」。'); return; }
    for (const j of pending) console.log(`${j.ytId}\t${j.parts} 份\t${j.title}`);
    return;
  }
  if (cmd === 'start') {
    const job = start(out, ytId);
    console.log(`「${job.title}」共 ${job.parts.length} 份。提示詞：`);
    for (const p of job.parts) console.log(`  第 ${p.n} 份（${p.from}–${p.to} 秒）：${show(promptFile(out, ytId, p.n))} → 回覆寫到 ${show(replyFile(out, ytId, p.n))}`);
    return;
  }
  if (cmd === 'check') {
    console.log(`✓ 第 ${n} 份通過（${check(out, ytId, Number(n))} 段）`);
    return;
  }
  if (cmd === 'finish') {
    console.log(`✓ 完成：共 ${finish(out, ytId)} 段，已寫出 ${show(join(out, resultName(ytId)))}。工具會自動帶入。`);
    return;
  }
  console.log('用法：node scripts/organize_job.mjs list | start <影片ID> | check <影片ID> <N> | finish <影片ID>');
  process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { main(process.argv.slice(2)); } catch (e) { console.error('✗ ' + e.message); process.exitCode = 1; }
}
