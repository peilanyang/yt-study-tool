// 瀏覽器內語音辨識（F7-b）的畫面：選檔 → 解碼成 16 kHz 單聲道 → 交給 Worker 逐區塊辨識 → 結果放進步驟 1。
'use strict';
import { $, toast, fmt } from './util.js';
import { checkFile, checkDuration, planBlocks, toMono, toSrt, sumProgress, guessLang, previewLines, MODELS, SAMPLE_RATE } from './asrCore.js';

let worker = null;
let running = false;
let cancelled = false;
let onDone = () => {};
let getTitle = () => '';
let langTouched = false;

/**
 * @param {(srt:string)=>void} done 辨識完成時把 SRT 文字交給步驟 1
 * @param {()=>string} title 目前影片的標題（剛加入的影片，標題要等一下才會抓到）
 */
export function initAsr(done, title) {
  onDone = done;
  getTitle = title;
  $('#asrLang').addEventListener('change', () => { langTouched = true; });
  // 展開這個區塊時再依標題猜一次語言：剛加入影片時標題可能還沒抓到
  $('#asrBox').addEventListener('toggle', () => {
    if ($('#asrBox').open && !running && !langTouched) $('#asrLang').value = guessLang(getTitle());
  });
  $('#asrStart').addEventListener('click', start);
  $('#asrCancel').addEventListener('click', () => cancel('已取消辨識。'));
  // 關掉「產生逐字稿」視窗就停止
  $('#dlgGen').addEventListener('close', () => { if (running) cancel('視窗關閉，已停止辨識。'); });
}

/** 開新的產生逐字稿視窗時重設；語言依影片標題預設 */
export function resetAsr() {
  if (running) return;
  langTouched = false;
  $('#asrFile').value = '';
  $('#asrLang').value = guessLang(getTitle());
  status('');
  $('#asrBar').hidden = true;
  showResult(null);
}

/** 在這個區塊直接顯示辨識結果的前幾行（不用再去展開別的區塊） */
function showResult(lines) {
  $('#asrResult').hidden = !lines;
  if (!lines) return;
  const p = previewLines(lines);
  $('#asrPreview').textContent = p.text;
  $('#asrMore').textContent = (p.more ? `…還有 ${p.more} 行。` : '') + '完整的辨識結果已放進步驟 1，同音字與錯字會在步驟 2 交給 Claude 整理時修正。';
}

function status(msg, cls = '') {
  const el = $('#asrStatus');
  el.className = 'status' + (cls ? ' ' + cls : '');
  el.textContent = msg;
}

function bar(pct) {
  const b = $('#asrBar');
  b.hidden = pct == null;
  if (pct != null) b.value = pct;
}

function setRunning(on) {
  running = on;
  $('#asrStart').hidden = on;
  $('#asrCancel').hidden = !on;
  $('#asrFile').disabled = on;
  $('#asrModel').disabled = on;
  $('#asrLang').disabled = on;
}

function cancel(msg) {
  cancelled = true;
  if (worker) { worker.terminate(); worker = null; } // 中途取消：直接結束 Worker，模型已快取，下次不用重下載
  setRunning(false);
  bar(null);
  status(msg);
}

/** 解碼成 16 kHz 單聲道（瀏覽器在解碼時順便轉取樣率） */
async function decode(file) {
  const ac = new AudioContext({ sampleRate: SAMPLE_RATE });
  try {
    const buf = await ac.decodeAudioData(await file.arrayBuffer());
    const chs = [];
    for (let i = 0; i < buf.numberOfChannels; i++) chs.push(buf.getChannelData(i));
    return { audio: toMono(chs), duration: buf.duration };
  } finally {
    ac.close();
  }
}

/** 等 Worker 回某種訊息；其他訊息交給 onOther */
function ask(msg, want, onOther) {
  return new Promise((resolve, reject) => {
    const w = worker;
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'error') reject(new Error(m.message));
      else if (m.type === want) resolve(m);
      else onOther?.(m);
    };
    // 通常是本機伺服器（start.bat 的黑色視窗）被關掉了，Worker 程式載入不到
    w.onerror = (e) => reject(new Error(e.message || '辨識程式無法啟動。請確認 start.bat 的黑色視窗還開著（關掉了就再執行一次 start.bat），再按 Ctrl+F5 重新整理'));
    w.postMessage(msg, msg.audio ? [msg.audio.buffer] : []);
  });
}

async function start() {
  const file = $('#asrFile').files[0];
  const err = checkFile(file);
  if (err) { status(err, 'err'); return; }
  if (!window.AudioContext || !window.Worker) { status('這個瀏覽器不支援，請用 Chrome 或 Edge。', 'err'); return; }
  cancelled = false;
  showResult(null);
  setRunning(true);
  try {
    status('讀取檔案中…（大檔案要等一下）');
    bar(null);
    let audio, duration;
    try {
      ({ audio, duration } = await decode(file));
    } catch {
      throw new Error('無法讀取這個檔案的聲音。請換成 mp3 或 m4a 再試。');
    }
    if (cancelled) return;
    const derr = checkDuration(duration);
    if (derr) throw new Error(derr);

    worker = new Worker(new URL('./asr-worker.js', import.meta.url), { type: 'module' });
    const model = MODELS[$('#asrModel').value] || MODELS.fast;
    status('準備辨識模型…');
    const ready = await ask({ type: 'load', model: model.id }, 'ready', (m) => {
      if (m.type !== 'progress') return;
      const p = sumProgress(m.files);
      if (p.total) {
        bar(p.pct);
        status(`下載辨識模型（只有第一次）：${(p.loaded / 1048576).toFixed(0)} / ${(p.total / 1048576).toFixed(0)} MB`);
      }
    });
    if (cancelled) return;
    const blocks = planBlocks(audio.length);
    const lang = $('#asrLang').value;
    const how = ready.device === 'webgpu' ? '顯示卡（WebGPU）' : 'CPU（WASM，較慢）';
    const lines = [];
    const t0 = Date.now();
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      // 預估剩餘時間：依已辨識的聲音長度比例推算（最後一塊通常較短）
      const left = i ? `，預估還要 ${fmt(((Date.now() - t0) / 1000) * ((audio.length - b.start) / b.start))}` : '';
      status(`辨識中：第 ${i + 1} / ${blocks.length} 區塊（${fmt(b.start / SAMPLE_RATE)} 起，用${how}${left}）`);
      bar(Math.floor((i / blocks.length) * 100));
      const chunk = audio.slice(b.start, b.end); // 複製一份交給 Worker
      const r = await ask({ type: 'run', id: i, audio: chunk, offset: b.start / SAMPLE_RATE, lang }, 'result');
      if (cancelled) return;
      lines.push(...r.lines);
    }
    worker.terminate(); worker = null;
    setRunning(false);
    bar(null);
    if (!lines.length) { status('辨識完成，但沒有聽到任何話。請確認檔案有人聲。', 'err'); return; }
    status(`✓ 辨識完成：${lines.length} 行，長度約 ${fmt(duration)}。請往下做步驟 2。`, 'ok');
    showResult(lines);
    onDone(toSrt(lines));
  } catch (e) {
    if (cancelled) return;
    if (worker) { worker.terminate(); worker = null; }
    setRunning(false);
    bar(null);
    status('辨識失敗：' + e.message, 'err');
    toast('語音辨識失敗');
  }
}
