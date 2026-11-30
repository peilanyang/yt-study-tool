// 雲端同步（F10）：讀寫使用者選的雲端硬碟資料夾（File System Access API）。合併規則在 syncMerge.js。
'use strict';
import { $, $$, toast } from './util.js';
import { normalizeState } from './model.js';
import { kv, shots, shotsOrig, forgetShotUrl, flush } from './store.js';
import { mergeAll, makeBase, videoFile, playlistsFile, fp } from './syncMerge.js';

const MAX_JSON = 50 * 1024 * 1024; // 資安規範 3.4：讀入檔案的大小上限
const MAX_IMG = 20 * 1024 * 1024;
const IMG_TYPES = ['image/png', 'image/jpeg'];
const ID = /^[\w-]{1,40}$/;
const ORPHAN_AGE = 60 * 60 * 1000; // 沒被任何筆記用到、超過 1 小時的截圖檔才清掉（避免刪到另一台剛寫的）

let ctx;
let dir = null; // FileSystemDirectoryHandle
let perm = 'none'; // none / granted / prompt
let running = false, again = false, timer = null, applying = false;
let lastAt = 0, lastErr = '';

export const isOn = () => !!dir && perm === 'granted';

export async function initSync(c) {
  ctx = c;
  const dlg = $('#dlgSync');
  $('#btnSync').addEventListener('click', onButton);
  $$('[data-close]', dlg).forEach((b) => b.addEventListener('click', () => dlg.close()));
  $('#syPick').addEventListener('click', pickFolder);
  $('#syNow').addEventListener('click', () => { dlg.close(); syncNow(true); });
  $('#syStop').addEventListener('click', stop);
  if (!('showDirectoryPicker' in window)) { $('#btnSync').hidden = true; return; }
  try {
    dir = (await kv.get('syncDir')) || null;
    lastAt = (await kv.get('syncInfo'))?.lastAt || 0;
  } catch { dir = null; }
  if (dir) {
    perm = await dir.queryPermission({ mode: 'readwrite' });
    if (perm === 'granted') syncNow();
  }
  renderStatus();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && isOn()) syncNow(); });
}

/** 資料有變更：5 秒後同步（連續變更只同步一次） */
export function onLocalChange() {
  if (applying || !isOn()) return;
  clearTimeout(timer);
  timer = setTimeout(() => syncNow(), 5000);
}

function renderStatus() {
  const b = $('#btnSync'), s = $('#syncState');
  b.classList.toggle('accent', !!dir && perm !== 'granted');
  if (!dir) { b.textContent = '☁ 同步'; s.textContent = ''; return; }
  if (perm !== 'granted') { b.textContent = '☁ 按一下恢復同步'; s.textContent = ''; return; }
  b.textContent = running ? '☁ 同步中…' : '☁ 同步';
  s.textContent = lastErr ? '⚠ 同步失敗' : lastAt ? `已同步 ${hhmm(lastAt)}` : '';
  s.title = lastErr;
}
const hhmm = (t) => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

async function onButton() {
  if (dir && perm !== 'granted') {
    // 權限要在使用者按按鈕時才能要求
    perm = await dir.requestPermission({ mode: 'readwrite' });
    renderStatus();
    if (perm === 'granted') syncNow(true);
    return;
  }
  openDialog();
}

function openDialog() {
  $('#syFolder').textContent = dir ? dir.name : '（還沒選）';
  $('#syLast').textContent = lastAt ? new Date(lastAt).toLocaleString('zh-TW') : '（還沒同步過）';
  $('#syErr').textContent = lastErr ? '上次錯誤：' + lastErr : '';
  $('#syNow').hidden = $('#syStop').hidden = !dir;
  $('#syPick').textContent = dir ? '換一個資料夾' : '選擇同步資料夾';
  $('#dlgSync').showModal();
}

async function pickFolder() {
  let h;
  try { h = await window.showDirectoryPicker({ id: 'ytsync', mode: 'readwrite', startIn: 'documents' }); } catch { return; }
  // 資料夾裡有其他東西、又不是同步資料夾時先確認
  const names = [];
  for await (const name of h.keys()) { names.push(name); if (names.length > 50) break; }
  const ours = names.includes('playlists.json') || names.includes('videos');
  if (names.length && !ours && !confirm(`「${h.name}」裡已經有其他檔案。建議另外建一個空資料夾專門用來同步。\n確定要用這個資料夾？`)) return;
  dir = h;
  perm = 'granted';
  await kv.set('syncDir', h);
  await kv.set('syncBase', { dir: h.name, units: {}, pls: undefined, files: {} }); // 換資料夾：從頭比對
  $('#dlgSync').close();
  toast(ours ? '已選擇同步資料夾，正在合併兩邊的資料…' : '已選擇同步資料夾，正在寫入資料…');
  syncNow(true);
}

async function stop() {
  if (!confirm('停止同步？這台電腦的資料會保留，資料夾裡的檔案也不會刪除。')) return;
  dir = null; perm = 'none'; lastErr = '';
  await kv.set('syncDir', null);
  $('#dlgSync').close();
  renderStatus();
  toast('已停止同步');
}

/** 正在輸入時先不要套用資料夾的變更，免得打斷 */
function busyEditing() {
  if ([...document.querySelectorAll('dialog[open]')].some((d) => d.id !== 'dlgSync')) return true; // 標註、匯出等視窗開著
  const a = document.activeElement;
  return !!a && (a.isContentEditable || /TEXTAREA|INPUT/.test(a.tagName));
}

export async function syncNow(manual = false) {
  if (!isOn()) return;
  if (running) { again = true; return; }
  if (!manual && busyEditing()) { clearTimeout(timer); timer = setTimeout(() => syncNow(), 5000); return; }
  running = true; renderStatus();
  try {
    const n = await doSync();
    lastErr = '';
    lastAt = Date.now();
    await kv.set('syncInfo', { lastAt });
    if (manual) toast(n.conflicts ? `已同步；有 ${n.conflicts} 筆兩台都改過，較舊的存在同步資料夾 conflicts` : '已同步');
    else if (n.conflicts) toast(`同步時有 ${n.conflicts} 筆兩台都改過，用了較新的；較舊的存在同步資料夾 conflicts`);
  } catch (e) {
    lastErr = e.name === 'NotAllowedError' ? '沒有資料夾權限' : e.message;
    if (e.name === 'NotAllowedError') perm = 'prompt';
    if (manual || e.name !== 'NotAllowedError') toast('同步失敗：' + lastErr);
  } finally {
    running = false;
    renderStatus();
    if (again) { again = false; syncNow(); }
  }
}

/* ---------- 檔案讀寫 ---------- */
async function fileIn(d, name) { try { return await (await d.getFileHandle(name)).getFile(); } catch { return null; } }
async function writeFile(d, name, data) {
  const h = await d.getFileHandle(name, { create: true });
  const w = await h.createWritable();
  await w.write(data);
  await w.close();
  return (await h.getFile()).lastModified;
}
async function removeFile(d, name) { try { await d.removeEntry(name); } catch { /* 已不存在 */ } }
async function readJson(file) {
  if (file.size > MAX_JSON) throw new Error(`${file.name} 超過大小上限`);
  const d = JSON.parse(await file.text());
  if (!d || d.app !== 'yt-study') throw new Error(`${file.name} 不是這個工具的同步檔`);
  return d;
}
/** 讀入的影片一律經過資料檢查（資安規範 3.4、3.9） */
function cleanVideo(id, raw) {
  const v = normalizeState({ videos: { [id]: raw } }).videos[id];
  return v || null;
}
async function readImg(d, name) {
  const f = await fileIn(d, name);
  if (!f || f.size > MAX_IMG || !IMG_TYPES.includes(f.type || (name.endsWith('.png') ? 'image/png' : ''))) return null;
  return new Blob([await f.arrayBuffer()], { type: f.type || 'image/png' });
}

async function doSync() {
  await flush();
  const base = (await kv.get('syncBase')) || { units: {}, files: {} };
  if (base.dir !== dir.name) Object.assign(base, { dir: dir.name, units: {}, pls: undefined, files: {} });
  const files = base.files || {};
  const vdir = await dir.getDirectoryHandle('videos', { create: true });
  const sdir = await dir.getDirectoryHandle('shots', { create: true });
  const odir = await dir.getDirectoryHandle('shots-orig', { create: true });

  // 1. 讀資料夾：只重讀修改時間變了的檔案
  const remote = { playlists: null, videos: new Map(), unchanged: new Set() };
  const remoteVfp = {};
  const pf = await fileIn(dir, 'playlists.json');
  if (pf && files['playlists.json'] !== pf.lastModified) {
    const d = await readJson(pf);
    remote.playlists = (Array.isArray(d.playlists) ? d.playlists : []).filter((p) => p && ID.test(String(p.id))).map((p) => ({
      id: String(p.id), name: String(p.name || '未命名清單').slice(0, 100), videos: (Array.isArray(p.videos) ? p.videos : []).filter((x) => ID.test(String(x))).map(String), ...(p.locked ? { locked: true } : {}),
    }));
    files['playlists.json'] = pf.lastModified;
  } else if (!pf) { remote.playlists = []; delete files['playlists.json']; }
  const seen = new Set();
  for await (const [name, h] of vdir.entries()) {
    const m = /^([\w-]{1,40})\.json$/.exec(name);
    if (!m || h.kind !== 'file') continue;
    const id = m[1];
    seen.add(id);
    const f = await h.getFile();
    const key = 'videos/' + name;
    if (files[key] === f.lastModified) { remote.unchanged.add(id); continue; }
    try {
      const v = cleanVideo(id, (await readJson(f)).video);
      if (v) { remote.videos.set(id, v); remoteVfp[id] = fp(videoFile(v)); files[key] = f.lastModified; }
      else remote.unchanged.add(id); // 讀不懂的檔案先不動它
    } catch { remote.unchanged.add(id); }
  }
  for (const k of Object.keys(files)) if (k.startsWith('videos/') && !seen.has(k.slice(7, -5))) delete files[k];

  // 2. 合併
  const local = ctx.state;
  const { state: merged0, conflicts, pickRemote, pushNotes } = mergeAll({ local, remote, base });
  const merged = normalizeState({ ...merged0, current: local.current, settings: local.settings, lastBackupAt: local.lastBackupAt });

  // 3. 截圖：資料夾版本的筆記讀圖進來；這台改過的筆記把圖寫出去（先寫圖，再寫影片檔）
  const used = new Set();
  for (const [vid, v] of Object.entries(merged.videos)) {
    for (const n of v.notes) {
      if (!n.shotId || !ID.test(n.shotId)) continue;
      used.add(n.shotId);
      const fromRemote = pickRemote.has(`${vid}:${n.id}`);
      const haveLocal = !!(await shots.get(n.shotId));
      if (fromRemote || !haveLocal) {
        const img = await readImg(sdir, n.shotId + '.png');
        if (img) {
          await shots.set(n.shotId, img);
          const o = await readImg(odir, n.shotId + '.png');
          if (o) await shotsOrig.set(n.shotId, o); else await shotsOrig.del(n.shotId);
          forgetShotUrl(n.shotId);
        }
      } else if (pushNotes.has(n.id) || !(await fileIn(sdir, n.shotId + '.png'))) {
        await writeFile(sdir, n.shotId + '.png', await shots.get(n.shotId));
        const o = await shotsOrig.get(n.shotId);
        if (o) await writeFile(odir, n.shotId + '.png', o); else await removeFile(odir, n.shotId + '.png');
      }
    }
  }
  // 這台被刪掉的筆記：把本機截圖也刪掉
  for (const v of Object.values(local.videos)) {
    for (const n of v.notes) if (n.shotId && !used.has(n.shotId)) { await shots.del(n.shotId); forgetShotUrl(n.shotId); }
  }
  // 資料夾裡沒人用、放了一陣子的截圖檔
  for (const d of [sdir, odir]) {
    for await (const [name, h] of d.entries()) {
      const id = name.replace(/\.png$/, '');
      if (h.kind !== 'file' || used.has(id)) continue;
      const f = await h.getFile();
      if (Date.now() - f.lastModified > ORPHAN_AGE) await removeFile(d, name);
    }
  }

  // 4. 寫影片檔：內容和資料夾不同才寫；合併後沒有的影片刪檔
  const vfp = base.vfp || {};
  for (const [id, v] of Object.entries(merged.videos)) {
    const want = fp(videoFile(v));
    const have = remote.videos.has(id) ? remoteVfp[id] : remote.unchanged.has(id) ? vfp[id] : null;
    if (want !== have) files['videos/' + id + '.json'] = await writeFile(vdir, id + '.json', JSON.stringify(videoFile(v)));
    vfp[id] = want;
  }
  for (const id of seen) if (!merged.videos[id]) { await removeFile(vdir, id + '.json'); delete files['videos/' + id + '.json']; delete vfp[id]; }
  for (const id of Object.keys(vfp)) if (!merged.videos[id]) delete vfp[id];

  // 5. 清單檔
  const plWant = fp(playlistsFile(merged.playlists));
  if (plWant !== base.plfp || !pf) files['playlists.json'] = await writeFile(dir, 'playlists.json', JSON.stringify(playlistsFile(merged.playlists)));

  // 6. 衝突：較舊的版本存檔
  if (conflicts.length) {
    const cdir = await dir.getDirectoryHandle('conflicts', { create: true });
    const t = new Date();
    const stamp = `${t.getFullYear()}${String(t.getMonth() + 1).padStart(2, '0')}${String(t.getDate()).padStart(2, '0')}-${String(t.getHours()).padStart(2, '0')}${String(t.getMinutes()).padStart(2, '0')}${String(t.getSeconds()).padStart(2, '0')}`;
    await writeFile(cdir, `${stamp}.json`, JSON.stringify({ app: 'yt-study', kind: 'conflicts', at: t.toISOString(), note: '兩台電腦都改過同一筆資料時，沒被採用的較舊版本', items: conflicts }, null, 2));
  }

  // 7. 記下這次同步的樣子
  await kv.set('syncBase', { dir: dir.name, ...makeBase(merged), files, vfp, plfp: plWant });

  // 8. 有資料夾來的變更才更新畫面
  const changed = fp({ p: local.playlists.map((p) => [p.id, p.name, p.videos]), v: local.videos }) !== fp({ p: merged.playlists.map((p) => [p.id, p.name, p.videos]), v: merged.videos });
  if (changed) {
    applying = true;
    try {
      ctx.state.playlists = merged.playlists;
      ctx.state.videos = merged.videos;
      if (ctx.state.current && !merged.videos[ctx.state.current]) ctx.state.current = null;
      ctx.save();
      ctx.renderAll();
    } finally { applying = false; }
  }
  return { conflicts: conflicts.length };
}
