import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  buildJob, parseJob, checkPartReply, buildResult, parseResult, jobName, resultName, validId, JOB_KIND,
} from '../../app/js/organizeJob.js';
import { writeJobIn, readResultIn } from '../../app/js/outputdir.js';
import { listJobs, start, check, finish, workDir } from '../../scripts/organize_job.mjs';

const ID = 'dQw4w9WgXcQ';
const PARTS = [{ prompt: 'P1', from: 0, to: 290 }, { prompt: 'P2', from: 300, to: 598.6 }];
const reply = (ts) => JSON.stringify(ts.map((t, i) => ({ t, sp: 'A', text: `第 ${i} 段`, para: i === 0 })));

test('檔名只接受 11 碼影片 ID', () => {
  assert.equal(jobName(ID), 'dQw4w9WgXcQ.organize-job.json');
  assert.equal(resultName(ID), 'dQw4w9WgXcQ.organized.json');
  assert.ok(!validId('../../x'));
  assert.throws(() => jobName('../evil/abc'), /ID/);
});

test('buildJob / parseJob：來回一致，格式不對會擋下', () => {
  const job = buildJob({ ytId: ID, title: '標題', parts: PARTS, authorChapters: [{ t: 0, title: '開場' }], created: 'x' });
  assert.equal(job.kind, JOB_KIND);
  assert.deepEqual(job.parts[1], { n: 2, from: 300, to: 599, prompt: 'P2' });
  assert.deepEqual(parseJob(JSON.stringify(job)), job);
  assert.throws(() => buildJob({ ytId: ID, parts: [] }), /字幕/);
  assert.throws(() => parseJob('{"kind":"other"}'), /不是/);
  assert.throws(() => parseJob(JSON.stringify({ ...job, version: 9 })), /版本/);
  assert.throws(() => parseJob(JSON.stringify({ ...job, parts: [{ n: 2, prompt: 'x', from: 0, to: 1 }] })), /第 1 份/);
});

test('checkPartReply：時間超出範圍、漏掉結尾、不是 JSON 都會擋下', () => {
  const part = { n: 1, from: 0, to: 290 };
  assert.equal(checkPartReply(reply([0, 120, 250]), part).length, 3);
  assert.throws(() => checkPartReply(reply([0, 400]), part), /範圍/);
  assert.throws(() => checkPartReply(reply([0, 100]), part), /漏掉/);
  assert.throws(() => checkPartReply('好的，以下是整理結果', part), /JSON/);
  assert.throws(() => checkPartReply('[]', part), /沒有任何段落/);
});

test('buildResult / parseResult：工具再驗證一次，影片不符就不匯入', () => {
  const job = buildJob({ ytId: ID, parts: PARTS });
  const replies = [JSON.parse(reply([0, 250])), JSON.parse(reply([300, 560]))];
  assert.throws(() => buildResult(job, replies.slice(0, 1)), /還有 1 份/);
  const text = JSON.stringify(buildResult(job, replies));
  const { segs, authorChapters } = parseResult(text, ID);
  assert.deepEqual(segs.map((s) => s.t), [0, 250, 300, 560]);
  assert.deepEqual(authorChapters, []);
  assert.throws(() => parseResult(text, 'aaaaaaaaaaa'), /不是這部影片/);
  assert.throws(() => parseResult('{"kind":"x"}', ID), /不是整理結果檔/);
});

function fakeDir() {
  const files = new Map();
  return {
    files,
    async getFileHandle(name, opt = {}) {
      if (!files.has(name)) { if (!opt.create) throw new Error('NotFound'); files.set(name, { text: '', mtime: 0 }); }
      const f = files.get(name);
      return {
        getFile: async () => ({ size: f.text.length, lastModified: f.mtime, text: async () => f.text }),
        createWritable: async () => ({ write: async (t) => { f.text = t; }, close: async () => { f.mtime = 100; } }),
      };
    },
  };
}

test('outputdir：寫工作檔、只讀比工作檔新的結果檔', async () => {
  const dir = fakeDir();
  assert.equal(await writeJobIn(dir, ID, '{"a":1}'), 100);
  assert.equal(dir.files.get(jobName(ID)).text, '{"a":1}');
  assert.equal(await readResultIn(dir, ID, 100), null);
  dir.files.set(resultName(ID), { text: 'old', mtime: 50 });
  assert.equal(await readResultIn(dir, ID, 100), null);
  dir.files.set(resultName(ID), { text: 'new', mtime: 150 });
  assert.equal(await readResultIn(dir, ID, 100), 'new');
});

test('organize_job.mjs：list → start → check → finish 完整流程', () => {
  const out = mkdtempSync(join(tmpdir(), 'organize-'));
  try {
    writeFileSync(join(out, jobName(ID)), JSON.stringify(buildJob({ ytId: ID, title: '測試影片', parts: PARTS })));
    assert.deepEqual(listJobs(out).map((j) => [j.ytId, j.parts, j.done]), [[ID, 2, false]]);
    start(out, ID);
    assert.equal(readFileSync(join(workDir(out, ID), 'part-2.prompt.txt'), 'utf8'), 'P2');
    writeFileSync(join(workDir(out, ID), 'part-1.reply.json'), reply([0, 250]));
    assert.equal(check(out, ID, 1), 2);
    assert.throws(() => finish(out, ID), /第 2 份還沒做/);
    writeFileSync(join(workDir(out, ID), 'part-2.reply.json'), reply([300]));
    assert.throws(() => check(out, ID, 2), /漏掉/);
    writeFileSync(join(workDir(out, ID), 'part-2.reply.json'), reply([300, 580]));
    assert.equal(finish(out, ID), 4);
    assert.ok(!existsSync(workDir(out, ID)));
    assert.equal(parseResult(readFileSync(join(out, resultName(ID)), 'utf8'), ID).segs.length, 4);
    assert.equal(listJobs(out)[0].done, true);
    assert.throws(() => start(out, '../../etc/x'), /11 碼/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
