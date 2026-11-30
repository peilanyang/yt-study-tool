// 雲端同步（F10）的合併邏輯：比對「上次同步、這台、資料夾」三份。純函式，不碰檔案。
// 單位：每個清單、每部影片的內容（不含筆記）、每則筆記。
'use strict';
import { INBOX } from './model.js';

/** 依鍵名排序的 JSON，讓同樣內容得到同樣字串 */
export function stable(o) {
  if (Array.isArray(o)) return '[' + o.map(stable).join(',') + ']';
  if (o && typeof o === 'object') return '{' + Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => JSON.stringify(k) + ':' + stable(o[k])).join(',') + '}';
  return JSON.stringify(o ?? null);
}

/** 53 位元雜湊（cyrb53），當作內容指紋 */
export function hash(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
export const fp = (o) => hash(stable(o));

/** 影片內容（不含筆記與更新時間） */
export function bodyOf(v) {
  const { notes, updatedAt, ...b } = v; // eslint-disable-line no-unused-vars
  return b;
}
/** 清單要同步的部分（收合狀態是每台電腦自己的） */
export function plOf(p) { return { id: p.id, name: p.name, videos: [...p.videos], ...(p.locked ? { locked: true } : {}) }; }

/**
 * 三份比對的判斷。
 * @param {string|null} fL 這台的指紋（沒有 = 已刪除或不存在）
 * @param {string|null} fR 資料夾的指紋
 * @param {string|undefined} fB 上次同步的指紋（undefined = 從沒同步過）
 * @param {number} tL 這台的更新時間
 * @param {number} tR 資料夾的更新時間
 * @returns {{pick:'local'|'remote', conflict:boolean}}
 */
export function decide(fL, fR, fB, tL = 0, tR = 0) {
  if (fL === fR) return { pick: 'local', conflict: false };
  if (fB === undefined) {
    if (fL === null) return { pick: 'remote', conflict: false };
    if (fR === null) return { pick: 'local', conflict: false };
    return { pick: tR > tL ? 'remote' : 'local', conflict: true };
  }
  const lc = fL !== fB, rc = fR !== fB;
  if (!lc) return { pick: 'remote', conflict: false };
  if (!rc) return { pick: 'local', conflict: false };
  // 兩邊都改了：一邊刪除、另一邊修改 → 保留修改
  if (fL === null) return { pick: 'remote', conflict: false };
  if (fR === null) return { pick: 'local', conflict: false };
  return { pick: tR > tL ? 'remote' : 'local', conflict: true };
}

/** 清單裡的影片順序：以資料夾為準，加上這台新加的、拿掉這台移除的 */
export function mergeList(base, local, remote) {
  if (!base) return [...new Set([...remote, ...local])];
  const out = remote.filter((x) => local.includes(x) || !base.includes(x));
  for (const x of local) if (!base.includes(x) && !out.includes(x)) out.push(x);
  return out;
}

/**
 * 合併清單。
 * @param {object[]} local 這台的清單
 * @param {object[]} remote 資料夾的清單
 * @param {object[]|undefined} base 上次同步的清單
 */
export function mergePlaylists(local, remote, base) {
  const L = new Map(local.map((p) => [p.id, p]));
  const R = new Map(remote.map((p) => [p.id, p]));
  const B = new Map((base || []).map((p) => [p.id, p]));
  const ids = [...new Set([...remote.map((p) => p.id), ...local.map((p) => p.id)])];
  const out = [];
  for (const id of ids) {
    const l = L.get(id), r = R.get(id), b = B.get(id);
    if (id === INBOX || (l && r)) {
      const ll = l || { id, name: '未分類', videos: [], locked: true }, rr = r || ll;
      const name = b && ll.name !== b.name ? ll.name : rr.name;
      out.push({ id, name, videos: mergeList(b && b.videos, ll.videos, rr.videos), ...(ll.locked || rr.locked ? { locked: true } : {}), collapsed: !!l?.collapsed });
    } else if (l) {
      // 資料夾沒有：從沒同步過 = 新的；同步過 = 另一台刪了，這台有改才保留
      if (!b || fp(plOf(l)) !== fp(plOf(b))) out.push(l);
    } else if (r) {
      if (!b || fp(plOf(r)) !== fp(plOf(b))) out.push({ ...plOf(r), collapsed: false });
    }
  }
  // 未分類固定在最前面
  out.sort((a, b) => (a.id === INBOX ? -1 : b.id === INBOX ? 1 : 0));
  return out;
}

const noteKey = (vid, nid) => `n:${vid}:${nid}`;
const bodyKey = (vid) => `vb:${vid}`;
const sortNotes = (notes) => notes.sort((a, b) => (a.t ?? 1e9) - (b.t ?? 1e9) || (a.created || 0) - (b.created || 0));

/**
 * 合併全部資料。
 * @param {object} p
 * @param {object} p.local 這台的 state
 * @param {{playlists:object[]|null, videos:Map<string,object>, unchanged:Set<string>}} p.remote
 *   資料夾內容：playlists 為 null 表示檔案沒變；videos 是這次讀到的影片；unchanged 是檔案沒變（沒重讀）的影片 id
 * @param {{units?:Object<string,string>, pls?:object[], vfp?:Object<string,string>}} p.base 上次同步紀錄
 */
export function mergeAll({ local, remote, base = {} }) {
  const units = base.units || {};
  const conflicts = [];
  const videos = {};
  const remoteIds = new Set([...remote.videos.keys(), ...remote.unchanged]);
  const ids = new Set([...Object.keys(local.videos), ...remoteIds]);
  const pickRemote = new Set(); // 用了資料夾版本的筆記（截圖要從資料夾讀）
  const pushNotes = new Set(); // 這台有改、要寫到資料夾的筆記

  for (const id of ids) {
    const l = local.videos[id];
    const unch = remote.unchanged.has(id);
    const r = remote.videos.get(id) || null;
    const inBase = units[bodyKey(id)] !== undefined;
    const fB = units[bodyKey(id)];
    const fL = l ? fp(bodyOf(l)) : null;
    const fR = unch ? fB : r ? fp(bodyOf(r)) : null;

    // 整部影片只在一邊：判斷是新增還是刪除
    const changedSinceBase = (v) => {
      if (fp(bodyOf(v)) !== fB) return true;
      const baseNotes = Object.keys(units).filter((k) => k.startsWith(`n:${id}:`));
      if (v.notes.length !== baseNotes.length) return true;
      return v.notes.some((n) => units[noteKey(id, n.id)] !== fp(n));
    };
    if (l && !r && !unch) {
      if (!inBase || changedSinceBase(l)) { videos[id] = l; l.notes.forEach((n) => pushNotes.add(n.id)); }
      continue;
    }
    if (!l && (r || unch)) {
      if (unch) continue; // 這台刪了、資料夾沒動 → 刪除
      if (!inBase || changedSinceBase(r)) { videos[id] = r; r.notes.forEach((n) => pickRemote.add(`${id}:${n.id}`)); }
      continue;
    }
    if (!l) continue;

    // 兩邊都有：內容與每則筆記分開判斷
    const d = decide(fL, fR, fB, l.updatedAt, r ? r.updatedAt : 0);
    const bodySrc = d.pick === 'remote' && r ? r : l;
    if (d.conflict) conflicts.push({ kind: 'video', videoId: id, title: l.title || r?.title || '', data: bodyOf(d.pick === 'remote' ? l : r) });

    const LN = new Map(l.notes.map((n) => [n.id, n]));
    const RN = new Map((r ? r.notes : []).map((n) => [n.id, n]));
    const nids = new Set([...LN.keys(), ...RN.keys(), ...(unch ? Object.keys(units).filter((k) => k.startsWith(`n:${id}:`)).map((k) => k.slice(`n:${id}:`.length)) : [])]);
    const notes = [];
    for (const nid of nids) {
      const ln = LN.get(nid) || null, rn = RN.get(nid) || null;
      const nb = units[noteKey(id, nid)];
      const nfL = ln ? fp(ln) : null;
      const nfR = unch ? nb ?? null : rn ? fp(rn) : null;
      const nd = decide(nfL, nfR, nb, ln?.updatedAt, rn?.updatedAt);
      const pick = nd.pick === 'remote' && !unch ? rn : nd.pick === 'remote' && unch ? null : ln;
      if (nd.conflict) conflicts.push({ kind: 'note', videoId: id, title: l.title || '', data: nd.pick === 'remote' ? ln : rn });
      if (pick) {
        notes.push(pick);
        if (pick === rn && nfL !== nfR) pickRemote.add(`${id}:${nid}`);
        if (pick === ln && nfL !== nfR) pushNotes.add(nid);
      }
    }
    videos[id] = { ...bodySrc, notes: sortNotes(notes), updatedAt: Math.max(l.updatedAt || 0, r?.updatedAt || 0) };
  }

  const remotePls = remote.playlists || base.pls || [];
  const playlists = mergePlaylists(local.playlists, remotePls, base.pls);
  return { state: { ...local, playlists, videos }, conflicts, pickRemote, pushNotes };
}

/** 寫到資料夾的影片檔內容 */
export function videoFile(v) { return { app: 'yt-study', kind: 'video', ver: 1, video: v }; }
/** 寫到資料夾的清單檔內容 */
export function playlistsFile(pls) { return { app: 'yt-study', kind: 'playlists', ver: 1, playlists: pls.map(plOf) }; }

/** 同步完成後的紀錄：每個單位的指紋與清單 */
export function makeBase(state) {
  const units = {};
  for (const [id, v] of Object.entries(state.videos)) {
    units[bodyKey(id)] = fp(bodyOf(v));
    for (const n of v.notes) units[noteKey(id, n.id)] = fp(n);
  }
  return { units, pls: state.playlists.map(plOf) };
}
