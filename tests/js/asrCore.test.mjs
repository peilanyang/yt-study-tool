import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkFile, checkDuration, planBlocks, toMono, dtypeFor, genOptions, guessLang, previewLines, chunksToLines, toSrt, sumProgress, SAMPLE_RATE, MAX_BYTES,
} from '../../app/js/asrCore.js';
import { parseSubtitles } from '../../app/js/subtitles.js';

test('checkFile：副檔名或 MIME、空檔、大小上限', () => {
  assert.equal(checkFile({ name: 'a.MP3', size: 10 }), '');
  assert.equal(checkFile({ name: 'clip', size: 10, type: 'video/mp4' }), '');
  assert.match(checkFile({ name: 'a.exe', size: 10, type: 'application/x-msdownload' }), /只接受/);
  assert.match(checkFile({ name: 'a.mp3', size: 0 }), /空的/);
  assert.match(checkFile({ name: 'a.mp4', size: MAX_BYTES + 1 }), /太大/);
  assert.match(checkFile(null), /選擇/);
});

test('checkDuration：沒有聲音、超過 60 分鐘', () => {
  assert.match(checkDuration(0), /沒有聲音/);
  assert.equal(checkDuration(3600), '');
  assert.match(checkDuration(3700), /超過 60 分鐘/);
});

test('planBlocks：每 5 分鐘一塊，太短的尾巴併到前一塊', () => {
  const B = 300 * SAMPLE_RATE;
  assert.deepEqual(planBlocks(B * 2 + 60 * SAMPLE_RATE), [{ start: 0, end: B }, { start: B, end: 2 * B }, { start: 2 * B, end: 2 * B + 60 * SAMPLE_RATE }]);
  assert.deepEqual(planBlocks(B + 5 * SAMPLE_RATE), [{ start: 0, end: B + 5 * SAMPLE_RATE }]);
  assert.deepEqual(planBlocks(100), [{ start: 0, end: 100 }]);
});

test('toMono：平均各聲道', () => {
  assert.deepEqual([...toMono([new Float32Array([1, 0]), new Float32Array([0, 1])])], [0.5, 0.5]);
  const one = new Float32Array([0.2]);
  assert.equal(toMono([one]), one);
});

test('dtypeFor / genOptions', () => {
  assert.deepEqual(dtypeFor('wasm'), { encoder_model: 'q8', decoder_model_merged: 'q8' });
  assert.equal(dtypeFor('webgpu', true).encoder_model, 'fp16');
  assert.equal(dtypeFor('webgpu', false).encoder_model, 'fp32');
  assert.equal(genOptions('zh').language, 'chinese');
  assert.equal(genOptions('en').language, 'english');
  assert.equal(guessLang('Excel 樞紐分析教學'), 'zh');
  assert.equal(guessLang('Pivot Tables in 10 minutes'), 'en');
  assert.equal(guessLang(undefined), 'en');
  assert.equal(genOptions('en').return_timestamps, true);
});

test('chunksToLines：加上區塊起點、略過空白與 [音樂]、補結束時間、去重', () => {
  const res = { chunks: [
    { timestamp: [0, 3.2], text: ' Hello  there ' },
    { timestamp: [3.2, 5], text: '[Music]' },
    { timestamp: [5, 7], text: 'again' },
    { timestamp: [7, 9], text: 'again' },
    { timestamp: [9, null], text: '最後一句' },
  ] };
  assert.deepEqual(chunksToLines(res, 300, 20), [
    { t: 300, end: 303.2, text: 'Hello there' },
    { t: 305, end: 309, text: 'again' },
    { t: 309, end: 320, text: '最後一句' },
  ]);
  assert.deepEqual(chunksToLines({ text: ' 只有文字 ' }, 0, 12), [{ t: 0, end: 12, text: '只有文字' }]);
  assert.deepEqual(chunksToLines({}, 0, 1), []);
});

test('toSrt：工具自己的字幕解析讀得回來', () => {
  const lines = [{ t: 0, end: 2.5, text: 'Hello' }, { t: 3725.04, end: 3727, text: '第二句' }];
  const srt = toSrt(lines);
  assert.ok(srt.startsWith('1\n00:00:00,000 --> 00:00:02,500\nHello\n'));
  assert.ok(srt.includes('01:02:05,040 --> 01:02:07,000'));
  assert.deepEqual(parseSubtitles(srt), [{ t: 0, text: 'Hello' }, { t: 3725.04, text: '第二句' }]);
});

test('previewLines：前幾行加時間，算出剩下幾行', () => {
  const lines = [{ t: 0, text: '大家好' }, { t: 65.7, text: '第二句' }, { t: 3600, text: '第三句' }];
  assert.deepEqual(previewLines(lines, 2), { text: '0:00　大家好\n1:05　第二句', more: 1 });
  assert.deepEqual(previewLines(lines), { text: '0:00　大家好\n1:05　第二句\n60:00　第三句', more: 0 });
  assert.deepEqual(previewLines([]), { text: '', more: 0 });
});

test('sumProgress', () => {
  assert.deepEqual(sumProgress({ a: { loaded: 50, total: 100 }, b: { loaded: 0, total: 100 } }), { loaded: 50, total: 200, pct: 25 });
  assert.equal(sumProgress({}).pct, 0);
});
