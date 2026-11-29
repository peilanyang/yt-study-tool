import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  joinText, buildParas, getParas, ensureArticle, setText, removePara, mergeNext, splitPara, insertMine, setZh,
  refreshZh, onSegMerged, chapterSlots, paraIndexAt, cleanParaReply, toPlainText, normalizeArticle, History,
} from '../../app/js/article.js';
import { normalizeState } from '../../app/js/model.js';

const segs = () => [
  { t: 0, sp: 'A', text: 'Welcome back.', zh: '歡迎回來。', para: true },
  { t: 5, sp: 'A', text: 'Today we build a pivot table.', zh: '今天做樞紐分析表。', para: false },
  { t: 12, sp: 'B', text: 'Check the header row first.', zh: '先檢查標題列。', para: false },
  { t: 41, sp: 'A', text: 'Click Insert.', zh: '按插入。', para: true },
];

test('接文字：英文加空白、中文不加', () => {
  assert.equal(joinText('Hello.', 'World'), 'Hello. World');
  assert.equal(joinText('你好。', '世界'), '你好。世界');
  assert.equal(joinText('', 'x'), 'x');
});

test('產生段落：para 標記或換講者時開新段，翻譯一起合併', () => {
  const p = buildParas(segs());
  assert.equal(p.length, 3);
  assert.deepEqual(p.map((x) => [x.t, x.sp, x.src]), [[0, 'A', [0, 1]], [12, 'B', [2]], [41, 'A', [3]]]);
  assert.equal(p[0].text, 'Welcome back. Today we build a pivot table.');
  assert.equal(p[0].zh, '歡迎回來。今天做樞紐分析表。');
});

test('未編輯時用逐字稿產生，編輯時另存一份，不動原始逐字稿', () => {
  const v = { segs: segs(), article: null };
  assert.equal(getParas(v).length, 3);
  const paras = ensureArticle(v);
  setText(paras, paras[0].id, 'text', '改過的字');
  assert.equal(v.segs[0].text, 'Welcome back.');
  assert.equal(getParas(v)[0].text, '改過的字');
});

test('改原文會標示翻譯「原文已修改」，改翻譯會清掉標示；沒變不算修改', () => {
  const p = buildParas(segs());
  assert.equal(setText(p, p[1].id, 'text', 'Check the header row first.'), false);
  assert.equal(setText(p, p[1].id, 'text', '  '), false);
  assert.equal(setText(p, p[1].id, 'text', 'Check headers.'), true);
  assert.equal(p[1].zhStale, true);
  setZh(p, p[1].id, '檢查標題。');
  assert.equal(p[1].zhStale, false);
  assert.equal(p[1].zh, '檢查標題。');
});

test('刪除、合併（至少留一段）', () => {
  const p = buildParas(segs());
  assert.equal(mergeNext(p, p[2].id), false);
  assert.equal(mergeNext(p, p[0].id), true);
  assert.equal(p.length, 2);
  assert.deepEqual(p[0].src, [0, 1, 2]);
  assert.equal(removePara(p, p[0].id), true);
  assert.equal(removePara(p, p[0].id), false);
  assert.equal(p.length, 1);
});

test('從游標處分段：時間依字數比例估算，有翻譯時兩段都標示需重翻', () => {
  const p = buildParas(segs());
  const id = splitPara(p, p[0].id, 'Welcome back.'.length);
  assert.ok(id);
  assert.equal(p.length, 4);
  assert.equal(p[0].text, 'Welcome back.');
  assert.equal(p[1].text, 'Today we build a pivot table.');
  assert.ok(p[1].t > 0 && p[1].t < 12);
  assert.equal(p[0].zhStale && p[1].zhStale, true);
  assert.equal(splitPara(p, p[0].id, 0), null);
  assert.equal(splitPara(p, p[0].id, p[0].text.length), null);
});

test('插入我的補充', () => {
  const p = buildParas(segs());
  const id = insertMine(p, p[1].id, '我的筆記');
  assert.equal(p[2].id, id);
  assert.equal(p[2].kind, 'mine');
  assert.equal(p[2].t, 12);
  insertMine(p, null);
  assert.equal(p[0].kind, 'mine');
});

test('整份重新翻譯：沒改過原文的段落跟著更新，改過的保留', () => {
  const s = segs();
  const p = buildParas(s);
  setText(p, p[1].id, 'text', 'Edited.');
  s.forEach((x) => { x.zh = '新' + x.zh; });
  refreshZh(p, s);
  assert.equal(p[0].zh, '新歡迎回來。新今天做樞紐分析表。');
  assert.equal(p[1].zh, '先檢查標題列。');
});

test('逐字稿合併後修正來源索引', () => {
  const p = buildParas(segs());
  onSegMerged(p, 3);
  assert.deepEqual(p.map((x) => x.src), [[0, 1], [2], [2]]);
});

test('章節小標題放在第一個時間到達的逐字稿段落前', () => {
  const p = buildParas(segs());
  insertMine(p, null, '前言');
  const m = chapterSlots(p, [{ t: 40, title: '建立' }, { t: 0, title: '開場' }]);
  assert.deepEqual([...m.entries()].map(([i, cs]) => [i, cs.map((c) => c.title)]), [[1, ['開場']], [3, ['建立']]]);
  assert.equal(paraIndexAt(p, 20), 2);
  assert.equal(paraIndexAt(p, 50), 3);
});

test('清理單段翻譯回覆；誤貼提示詞要提示', () => {
  assert.equal(cleanParaReply('```\n「你好」\n```'), '你好');
  assert.throws(() => cleanParaReply('請…只回覆翻譯後的文字…'), /提示詞/);
  assert.throws(() => cleanParaReply('  '));
});

test('複製全文：章節小標題、時間、講者、雙語', () => {
  const p = buildParas(segs());
  insertMine(p, p[0].id, '補充');
  const t = toPlainText(p, [{ t: 0, title: 'Intro', summary: 'S', zhTitle: '開場', zhSummary: '摘要' }], { A: '主持人', B: '來賓' }, 'bi');
  assert.match(t, /^## 0 Intro\n摘要\n/);
  assert.match(t, /\[0\] 主持人：Welcome back\. Today we build a pivot table\.\n歡迎回來。/);
  assert.match(t, /（我的補充）補充/);
  assert.match(t, /\[12\] 來賓：Check/);
});

test('讀入資料：只保留已知欄位，壞資料丟掉', () => {
  assert.equal(normalizeArticle(null), null);
  assert.equal(normalizeArticle({ paras: [] }), null);
  const a = normalizeArticle({ paras: [{ id: 'x', kind: 'evil', t: -5, sp: '<b>', text: 'hi', zh: 1, zhStale: 'yes', src: [1, 'a'], extra: 1 }, { text: 3 }] });
  assert.deepEqual(a.paras, [{ id: 'x', kind: 'tr', t: 0, sp: '', text: 'hi', fmt: [], zh: '1', zhFmt: [], zhStale: false, src: [1] }]);
  const st = normalizeState({ videos: { v1: { ytId: 'dQw4w9WgXcQ', segs: [{ t: 0, text: 'a' }], article: { paras: [{ id: 'q', kind: 'mine', text: 'm' }] } } } });
  assert.equal(st.videos.v1.article.paras[0].kind, 'mine');
});

test('復原 / 重做', () => {
  const h = new History(2);
  assert.equal(h.undo('now'), undefined);
  h.push(null); h.push('a'); h.push('b');
  assert.equal(h.undo('c'), 'b');
  assert.equal(h.undo('b'), 'a');
  assert.equal(h.undo('a'), undefined); // 超過上限的最舊一筆已丟掉
  assert.equal(h.redo('a'), 'b');
  h.push('x');
  assert.equal(h.canRedo(), false);
});

test('文字格式跟著段落編輯：修改、分段、合併、重新翻譯', () => {
  const paras = [
    { id: 'a', kind: 'tr', t: 0, sp: 'A', text: '重要的步驟', fmt: [{ s: 0, e: 2, u: true }], zh: '', zhStale: false, src: [0] },
    { id: 'b', kind: 'tr', t: 10, sp: 'A', text: '下一段', fmt: [{ s: 0, e: 3, c: 'r' }], zh: '', zhStale: false, src: [1] },
  ];
  // 只改格式也算修改
  assert.equal(setText(paras, 'a', 'text', '重要的步驟', [{ s: 3, e: 5, c: 'b' }]), true);
  assert.deepEqual(paras[0].fmt, [{ s: 3, e: 5, c: 'b' }]);
  assert.equal(setText(paras, 'a', 'text', '重要的步驟', [{ s: 3, e: 5, c: 'b' }]), false);
  // 沒給格式：在前面加字，格式往後移
  setText(paras, 'a', 'text', '很重要的步驟');
  assert.deepEqual(paras[0].fmt, [{ s: 4, e: 6, c: 'b' }]);
  // 分段：後半段帶走自己的格式
  const nb = splitPara(paras, 'a', 4);
  assert.equal(paras[0].text, '很重要的'); assert.deepEqual(paras[0].fmt, []);
  assert.equal(paras[1].text, '步驟'); assert.deepEqual(paras[1].fmt, [{ s: 0, e: 2, c: 'b' }]);
  // 合併：後段格式位置往後移
  mergeNext(paras, nb);
  assert.equal(paras[1].text, '步驟下一段');
  assert.deepEqual(paras[1].fmt, [{ s: 0, e: 2, c: 'b' }, { s: 2, e: 5, c: 'r' }]);
  // 英文合併中間加空白
  const en = [{ id: 'x', kind: 'tr', t: 0, text: 'Hello', fmt: [], zh: '' }, { id: 'y', kind: 'tr', t: 1, text: 'world', fmt: [{ s: 0, e: 5, u: true }], zh: '' }];
  mergeNext(en, 'x');
  assert.equal(en[0].text, 'Hello world'); assert.deepEqual(en[0].fmt, [{ s: 6, e: 11, u: true }]);
  // 貼上新翻譯：中文格式清掉
  const z = [{ id: 'z', kind: 'tr', t: 0, text: 'a', zh: '舊', zhFmt: [{ s: 0, e: 1, c: 'r' }] }];
  setZh(z, 'z', '新'); assert.deepEqual(z[0].zhFmt, []);
});
