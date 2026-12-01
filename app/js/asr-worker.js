// 瀏覽器內語音辨識的 Worker（F7-b）：載入 Whisper、逐區塊辨識。頁面在辨識時仍可操作。
// 訊息：頁面 → {type:'load', model} / {type:'run', id, audio, offset, lang}
//       Worker → {type:'progress', files} / {type:'ready', device} / {type:'result', id, lines} / {type:'error', message}
import { pipeline, env } from '../vendor/transformers-4.3.2/transformers.min.js';
import { dtypeFor, genOptions, chunksToLines, SAMPLE_RATE } from './asrCore.js';

// 程式庫與 WASM 都從專案內載入（ADR-10），模型從 Hugging Face 下載並快取在瀏覽器
env.allowLocalModels = false;
env.useBrowserCache = true;
env.backends.onnx.wasm.wasmPaths = new URL('../vendor/transformers-4.3.2/', import.meta.url).href;
env.backends.onnx.wasm.numThreads = 1; // 頁面沒有跨來源隔離（為了 YouTube 嵌入），只能單執行緒
env.backends.onnx.wasm.proxy = false;

let asr = null;
let loadedModel = '';
let device = 'wasm';

async function gpuInfo() {
  try {
    const a = await navigator.gpu?.requestAdapter();
    return a ? { ok: true, f16: a.features.has('shader-f16') } : { ok: false };
  } catch { return { ok: false }; }
}

async function load(model) {
  if (asr && loadedModel === model) return;
  if (asr) { await asr.dispose?.(); asr = null; }
  const files = {};
  const progress_callback = (p) => {
    if (p.status === 'progress' && p.file) {
      files[p.file] = { loaded: p.loaded, total: p.total };
      postMessage({ type: 'progress', files });
    }
  };
  const gpu = await gpuInfo();
  if (gpu.ok) {
    try {
      asr = await pipeline('automatic-speech-recognition', model, { device: 'webgpu', dtype: dtypeFor('webgpu', gpu.f16), progress_callback });
      device = 'webgpu';
    } catch (e) {
      console.warn('WebGPU 無法使用，改用 WASM：', e);
      asr = null;
    }
  }
  if (!asr) {
    asr = await pipeline('automatic-speech-recognition', model, { device: 'wasm', dtype: dtypeFor('wasm'), progress_callback });
    device = 'wasm';
  }
  loadedModel = model;
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'load') {
      await load(m.model);
      postMessage({ type: 'ready', device });
    } else if (m.type === 'run') {
      const res = await asr(m.audio, genOptions(m.lang));
      postMessage({ type: 'result', id: m.id, lines: chunksToLines(res, m.offset, m.audio.length / SAMPLE_RATE) });
    }
  } catch (err) {
    postMessage({ type: 'error', message: String(err?.message || err) });
  }
};
