// 瀏覽器內語音辨識（F7-b）的純函式：檔案檢查、切區塊、模型設定、結果轉字幕。
'use strict';

export const SAMPLE_RATE = 16000;
export const BLOCK_SEC = 300; // 每 5 分鐘一個區塊
export const MAX_SEC = 60 * 60; // 最長 60 分鐘
export const MAX_BYTES = 1024 * 1024 * 1024; // 1 GB：整個檔案要讀進記憶體解碼
const EXTS = ['mp3', 'm4a', 'mp4', 'webm', 'wav', 'ogg', 'aac', 'mov'];

/**
 * 檢查使用者選的檔案。
 * @param {{name:string, size:number, type?:string}} f
 * @returns {string} 錯誤訊息；空字串代表可以用
 */
export function checkFile(f) {
  if (!f) return '請先選擇檔案';
  const ext = String(f.name || '').toLowerCase().split('.').pop();
  const typeOk = /^(audio|video)\//.test(f.type || '');
  if (!EXTS.includes(ext) && !typeOk) return '只接受音檔或影片檔（mp3、m4a、mp4、webm 等）';
  if (!f.size) return '檔案是空的';
  if (f.size > MAX_BYTES) return '檔案太大（上限 1 GB）。請改用 Windows 小程式，或先轉成 mp3 再試';
  return '';
}

/** 檢查解碼後的長度 */
export function checkDuration(sec) {
  if (!(sec > 0.5)) return '檔案裡沒有聲音';
  if (sec > MAX_SEC + 5) return `檔案長 ${Math.round(sec / 60)} 分鐘，超過 60 分鐘上限。請改用 Windows 小程式`;
  return '';
}

/**
 * 切成 5 分鐘區塊（以樣本數計）。最後一塊太短（< 10 秒）就併到前一塊。
 * @param {number} samples 總樣本數
 * @returns {{start:number, end:number}[]}
 */
export function planBlocks(samples, block = BLOCK_SEC * SAMPLE_RATE) {
  const out = [];
  for (let s = 0; s < samples; s += block) out.push({ start: s, end: Math.min(samples, s + block) });
  if (out.length > 1 && out[out.length - 1].end - out[out.length - 1].start < 10 * SAMPLE_RATE) {
    out[out.length - 2].end = out.pop().end;
  }
  return out;
}

/** 多聲道平均成單聲道 */
export function toMono(channels) {
  if (channels.length === 1) return channels[0];
  const n = channels[0].length, out = new Float32Array(n);
  for (const ch of channels) for (let i = 0; i < n; i++) out[i] += ch[i];
  for (let i = 0; i < n; i++) out[i] /= channels.length;
  return out;
}

export const MODELS = {
  fast: { id: 'onnx-community/whisper-base', label: '快速（whisper-base）' },
  accurate: { id: 'onnx-community/whisper-small', label: '準確（whisper-small）' },
};

/**
 * 模型的精度設定：WebGPU 用編碼器 fp32 / fp16 + 解碼器 q4；WASM 用 q8（檔案小、CPU 快）。
 * @param {'webgpu'|'wasm'} device
 * @param {boolean} f16 顯示卡支援 shader-f16
 */
export function dtypeFor(device, f16 = false) {
  if (device === 'webgpu') return { encoder_model: f16 ? 'fp16' : 'fp32', decoder_model_merged: 'q4' };
  return { encoder_model: 'q8', decoder_model_merged: 'q8' };
}

/** 辨識參數。Transformers.js 不會自動偵測語言（沒指定就當英文），所以一定要指定 */
export function genOptions(lang) {
  return { return_timestamps: true, chunk_length_s: 30, stride_length_s: 5, task: 'transcribe', language: lang === 'zh' ? 'chinese' : 'english' };
}

/** 依影片標題猜預設語言：標題有中文字就選中文 */
export function guessLang(title) {
  return /[㐀-鿿]/.test(String(title || '')) ? 'zh' : 'en';
}

/**
 * 把一個區塊的辨識結果轉成字幕行，時間加上區塊起點。
 * @param {{text?:string, chunks?:{timestamp:[number, number|null], text:string}[]}} res
 * @param {number} offset 區塊起點（秒）
 * @param {number} blockLen 區塊長度（秒），結束時間缺漏時用
 * @returns {{t:number, end:number, text:string}[]}
 */
export function chunksToLines(res, offset, blockLen) {
  const chunks = res?.chunks?.length ? res.chunks : res?.text ? [{ timestamp: [0, blockLen], text: res.text }] : [];
  const out = [];
  for (const c of chunks) {
    const text = String(c.text || '').replace(/\s+/g, ' ').trim();
    if (!text || /^\[.*\]$|^\(.*\)$/.test(text)) continue; // 空白、[音樂] 之類
    const [s0, e0] = c.timestamp || [];
    const s = Math.max(0, Math.min(blockLen, Number.isFinite(s0) ? s0 : 0));
    const e = Math.max(s, Math.min(blockLen, Number.isFinite(e0) ? e0 : blockLen));
    const line = { t: round(offset + s), end: round(offset + e), text };
    const prev = out[out.length - 1];
    if (prev && prev.text === text) { prev.end = line.end; continue; } // Whisper 偶爾重複
    out.push(line);
  }
  return out;
}

const round = (x) => Math.round(x * 100) / 100;

function srtTime(sec) {
  const ms = Math.round(sec * 1000);
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
}

/** 字幕行 → SRT 文字（與小程式輸出同格式，接著走 F2） */
export function toSrt(lines) {
  return lines.map((l, i) => `${i + 1}\n${srtTime(l.t)} --> ${srtTime(Math.max(l.end ?? l.t, l.t))}\n${l.text}\n`).join('\n');
}

/**
 * 辨識完成後在畫面上預覽的文字：前幾行，每行「分:秒　文字」。
 * @returns {{text:string, more:number}} more = 沒顯示的行數
 */
export function previewLines(lines, n = 6) {
  const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  return { text: lines.slice(0, n).map((l) => `${mmss(l.t)}　${l.text}`).join('\n'), more: Math.max(0, lines.length - n) };
}

/** 下載進度：把每個檔案的 loaded / total 加總 */
export function sumProgress(files) {
  let loaded = 0, total = 0;
  for (const f of Object.values(files)) { loaded += f.loaded || 0; total += f.total || 0; }
  return { loaded, total, pct: total ? Math.min(100, Math.floor((loaded / total) * 100)) : 0 };
}
