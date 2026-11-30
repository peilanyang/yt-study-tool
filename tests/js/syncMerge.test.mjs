import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stable, hash, decide, mergeList, mergePlaylists, mergeAll, makeBase, bodyOf, videoFile, playlistsFile } from '../../app/js/syncMerge.js';

const clone = (o) => JSON.parse(JSON.stringify(o));

test('stable / hash：鍵的順序不影響', () => {
  assert.equal(stable({ b: 1, a: [1, { d: 2, c: 3 }] }), '{"a":[1,{"c":3,"d":2}],"b":1}');
  assert.equal(hash(stable({ a: 1, b: 2 })), hash(stable({ b: 2, a: 1 })));
  assert.notEqual(hash('a'), hash('b'));
});

test('decide：三份比對', () => {
  assert.deepEqual(decide('x', 'x', 'b'), { pick: 'local', conflict: false });
  assert.deepEqual(decide('b', 'r', 'b'), { pick: 'remote', conflict: false }); // 只有資料夾改
  assert.deepEqual(decide('l', 'b', 'b'), { pick: 'local', conflict: false }); // 只有這台改
  assert.deepEqual(decide(null, 'b', 'b'), { pick: 'local', conflict: false }); // 這台刪、資料夾沒動 → 刪
  assert.deepEqual(decide('b', null, 'b'), { pick: 'remote', conflict: false }); // 資料夾刪、這台沒動 → 刪
  assert.deepEqual(decide(null, 'r', 'b'), { pick: 'remote', conflict: false }); // 這台刪、資料夾改 → 保留修改
  assert.deepEqual(decide('l', null, 'b'), { pick: 'local', conflict: false });
  assert.deepEqual(decide('l', 'r', 'b', 5, 9), { pick: 'remote', conflict: true }); // 兩邊都改 → 較新
  assert.deepEqual(decide('l', 'r', 'b', 9, 5), { pick: 'local', conflict: true });
  assert.deepEqual(decide('l', null, undefined), { pick: 'local', conflict: false }); // 沒同步過：新的
  assert.deepEqual(decide(null, 'r', undefined), { pick: 'remote', conflict: false });
});

test('mergeList：兩台各加一部影片都保留，刪除也同步', () => {
  assert.deepEqual(mergeList(['a', 'b'], ['a', 'b', 'x'], ['a', 'b', 'y']), ['a', 'b', 'y', 'x']);
  assert.deepEqual(mergeList(['a', 'b'], ['b'], ['a', 'b']), ['b']); // 這台移除 a
  assert.deepEqual(mergeList(['a', 'b'], ['a', 'b'], ['b']), ['b']); // 另一台移除 a
  assert.deepEqual(mergeList(undefined, ['a', 'x'], ['a', 'y']), ['a', 'y', 'x']);
});

test('mergePlaylists：改名、新增、刪除、未分類固定在前', () => {
  const base = [{ id: 'inbox', name: '未分類', videos: ['v1'], locked: true }, { id: 'p1', name: 'Excel', videos: [] }, { id: 'p2', name: '舊', videos: [] }];
  const local = [{ id: 'inbox', name: '未分類', videos: ['v1', 'v2'], locked: true, collapsed: true }, { id: 'p1', name: 'Excel 進階', videos: [] }, { id: 'p3', name: '新清單', videos: [] }];
  const remote = [{ id: 'p1', name: 'Excel', videos: ['v9'] }, { id: 'inbox', name: '未分類', videos: ['v1', 'v3'], locked: true }, { id: 'p2', name: '舊', videos: [] }];
  const out = mergePlaylists(local, remote, base);
  assert.deepEqual(out.map((p) => p.id), ['inbox', 'p1', 'p3']); // p2 這台刪了、資料夾沒動 → 刪
  assert.deepEqual(out[0].videos, ['v1', 'v3', 'v2']);
  assert.equal(out[0].collapsed, true);
  assert.equal(out[1].name, 'Excel 進階');
  assert.deepEqual(out[1].videos, ['v9']);
});

const V = (id, extra = {}) => ({ id, ytId: 'dQw4w9WgXcQ', title: 'T', mode: 'transcript', speakers: { A: 'A' }, segs: [{ t: 0, sp: 'A', text: 'hi', zh: '', para: true }], notes: [], authorChapters: [], chapters: [], article: null, added: 1, updatedAt: 100, ...extra });
const N = (id, text, updatedAt = 100, extra = {}) => ({ id, t: 1, text, shotId: null, created: 1, updatedAt, ...extra });
const S = (videos) => ({ schema: 2, playlists: [{ id: 'inbox', name: '未分類', videos: Object.keys(videos), locked: true }], videos, current: null, settings: {}, lastBackupAt: 0 });

test('mergeAll：第一次同步，這台與資料夾的內容合在一起', () => {
  const local = S({ a: V('a', { notes: [N('n1', '本機筆記', 100, { shotId: 's1' })] }) });
  const remote = { playlists: [{ id: 'inbox', name: '未分類', videos: ['b'], locked: true }], videos: new Map([['b', V('b', { notes: [N('n2', '另一台', 100, { shotId: 's2' })] })]]), unchanged: new Set() };
  const r = mergeAll({ local, remote, base: {} });
  assert.deepEqual(Object.keys(r.state.videos).sort(), ['a', 'b']);
  assert.deepEqual(r.state.playlists[0].videos, ['b', 'a']);
  assert.ok(r.pushNotes.has('n1'));
  assert.ok(r.pickRemote.has('b:n2'));
  assert.equal(r.conflicts.length, 0);
});

test('mergeAll：A 改筆記、B 改逐字稿，兩邊的修改都保留', () => {
  const start = S({ a: V('a', { notes: [N('n1', '原本')] }) });
  const base = makeBase(start);
  const local = clone(start); // 這台改筆記
  local.videos.a.notes[0] = N('n1', '這台改的筆記', 300);
  local.videos.a.updatedAt = 300;
  const rv = clone(start.videos.a); // 資料夾（另一台）改逐字稿
  rv.segs[0].text = '另一台改的逐字稿';
  rv.updatedAt = 200;
  const r = mergeAll({ local, remote: { playlists: null, videos: new Map([['a', rv]]), unchanged: new Set() }, base });
  const v = r.state.videos.a;
  assert.equal(v.segs[0].text, '另一台改的逐字稿');
  assert.equal(v.notes[0].text, '這台改的筆記');
  assert.equal(r.conflicts.length, 0);
  assert.ok(r.pushNotes.has('n1'));
});

test('mergeAll：兩台都改同一則筆記 → 較新的勝出，較舊的進衝突', () => {
  const start = S({ a: V('a', { notes: [N('n1', '原本')] }) });
  const base = makeBase(start);
  const local = clone(start); local.videos.a.notes[0] = N('n1', '這台', 200);
  const rv = clone(start.videos.a); rv.notes[0] = N('n1', '另一台（較新）', 400);
  const r = mergeAll({ local, remote: { playlists: null, videos: new Map([['a', rv]]), unchanged: new Set() }, base });
  assert.equal(r.state.videos.a.notes[0].text, '另一台（較新）');
  assert.equal(r.conflicts.length, 1);
  assert.equal(r.conflicts[0].kind, 'note');
  assert.equal(r.conflicts[0].data.text, '這台');
  assert.ok(r.pickRemote.has('a:n1'));
});

test('mergeAll：刪除筆記與影片會同步；檔案沒變時不需重讀', () => {
  const start = S({ a: V('a', { notes: [N('n1', 'x'), N('n2', 'y')] }), b: V('b') });
  const base = makeBase(start);
  // 這台刪了 n2 與影片 b；資料夾兩個檔都沒變
  const local = clone(start);
  local.videos.a.notes = local.videos.a.notes.filter((n) => n.id !== 'n2');
  delete local.videos.b;
  local.playlists[0].videos = ['a'];
  let r = mergeAll({ local, remote: { playlists: null, videos: new Map(), unchanged: new Set(['a', 'b']) }, base });
  assert.deepEqual(Object.keys(r.state.videos), ['a']);
  assert.deepEqual(r.state.videos.a.notes.map((n) => n.id), ['n1']);
  assert.deepEqual(r.state.playlists[0].videos, ['a']);

  // 另一台刪了 n1 與影片 b（資料夾沒有 b 檔）；這台沒動
  const rv = clone(start.videos.a); rv.notes = rv.notes.filter((n) => n.id !== 'n1');
  r = mergeAll({ local: clone(start), remote: { playlists: [{ id: 'inbox', name: '未分類', videos: ['a'], locked: true }], videos: new Map([['a', rv]]), unchanged: new Set() }, base });
  assert.deepEqual(Object.keys(r.state.videos), ['a']);
  assert.deepEqual(r.state.videos.a.notes.map((n) => n.id), ['n2']);
  assert.deepEqual(r.state.playlists[0].videos, ['a']);
});

test('mergeAll：另一台刪了影片，但這台有改 → 保留這台的', () => {
  const start = S({ b: V('b', { notes: [N('n1', 'x')] }) });
  const base = makeBase(start);
  const local = clone(start); local.videos.b.notes[0] = N('n1', '這台改了', 500);
  const r = mergeAll({ local, remote: { playlists: [{ id: 'inbox', name: '未分類', videos: [], locked: true }], videos: new Map(), unchanged: new Set() }, base });
  assert.ok(r.state.videos.b);
  assert.ok(r.pushNotes.has('n1'));
});

test('檔案格式：videoFile / playlistsFile 不含每台電腦自己的設定', () => {
  const s = S({ a: V('a') });
  s.playlists[0].collapsed = true;
  assert.equal(videoFile(s.videos.a).video.id, 'a');
  assert.deepEqual(playlistsFile(s.playlists).playlists[0], { id: 'inbox', name: '未分類', videos: ['a'], locked: true });
  assert.equal(bodyOf(s.videos.a).notes, undefined);
});
