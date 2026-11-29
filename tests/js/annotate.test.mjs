import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COLORS, normalizeAnn, nextNum, shapeFromDrag, hitTest, moveShape, bounds, arrowHead, strokePx, fontPx, drawShapes,
} from '../../app/js/annotate.js';
import { normalizeState } from '../../app/js/model.js';

const st = { color: COLORS.red, width: 4 };

test('shapeFromDrag：方框座標正規化，太小的拖曳不算', () => {
  assert.deepEqual(shapeFromDrag('rect', { x: 50, y: 40 }, { x: 10, y: 20 }, st), { type: 'rect', x: 10, y: 20, w: 40, h: 20, color: COLORS.red, width: 4 });
  assert.equal(shapeFromDrag('ellipse', { x: 5, y: 5 }, { x: 6, y: 6 }, st), null);
  assert.equal(shapeFromDrag('hl', { x: 0, y: 0 }, { x: 30, y: 10 }, st).type, 'hl');
});

test('shapeFromDrag：線條按住 Shift 只畫水平或垂直', () => {
  assert.deepEqual(shapeFromDrag('line', { x: 0, y: 0 }, { x: 100, y: 12 }, st, true), { type: 'line', x1: 0, y1: 0, x2: 100, y2: 0, color: COLORS.red, width: 4 });
  const v = shapeFromDrag('arrow', { x: 0, y: 0 }, { x: 10, y: 80 }, st, true);
  assert.equal(v.x2, 0); assert.equal(v.y2, 80);
  assert.equal(shapeFromDrag('line', { x: 0, y: 0 }, { x: 1, y: 1 }, st), null);
});

test('nextNum：標號自動遞增', () => {
  assert.equal(nextNum([]), 1);
  assert.equal(nextNum([{ type: 'num', n: 1 }, { type: 'rect' }, { type: 'num', n: 3 }]), 4);
});

test('hitTest：方框點邊線才選到、內部不算；上層優先', () => {
  const shapes = [
    { type: 'rect', x: 10, y: 10, w: 100, h: 50, color: COLORS.red, width: 4 },
    { type: 'hl', x: 0, y: 0, w: 30, h: 30, color: COLORS.yellow, width: 4 },
  ];
  assert.equal(hitTest(shapes, 60, 11), 0);
  assert.equal(hitTest(shapes, 60, 35), -1);
  assert.equal(hitTest(shapes, 15, 15), 1);
  assert.equal(hitTest(shapes, 300, 300), -1);
});

test('hitTest：線條、橢圓、文字、標號', () => {
  const shapes = [
    { type: 'line', x1: 0, y1: 0, x2: 100, y2: 100, color: COLORS.red, width: 4 },
    { type: 'ellipse', x: 200, y: 0, w: 100, h: 100, color: COLORS.red, width: 4 },
    { type: 'text', x: 0, y: 200, text: 'Hi', size: 20, color: COLORS.red },
    { type: 'num', x: 300, y: 300, n: 1, size: 20, color: COLORS.red },
  ];
  assert.equal(hitTest(shapes, 50, 52), 0);
  assert.equal(hitTest(shapes, 300, 50), 1); // 橢圓右側邊線
  assert.equal(hitTest(shapes, 250, 50), -1); // 橢圓中心
  assert.equal(hitTest(shapes, 10, 210), 2);
  assert.equal(hitTest(shapes, 305, 295), 3);
});

test('moveShape 不改原物件', () => {
  const a = { type: 'arrow', x1: 0, y1: 0, x2: 10, y2: 10, color: COLORS.red, width: 4 };
  const b = moveShape(a, 5, -2);
  assert.deepEqual([b.x1, b.y1, b.x2, b.y2], [5, -2, 15, 8]);
  assert.equal(a.x1, 0);
  assert.deepEqual(moveShape({ type: 'num', x: 1, y: 1, n: 1 }, 2, 3).x, 3);
});

test('bounds 與 arrowHead', () => {
  assert.deepEqual(bounds({ type: 'line', x1: 50, y1: 10, x2: 0, y2: 30 }), { x: 0, y: 10, w: 50, h: 20 });
  const h = arrowHead({ x1: 0, y1: 0, x2: 100, y2: 0, width: 4 });
  assert.deepEqual(h[0], [100, 0]);
  assert.ok(h[1][0] < 100 && h[2][0] < 100);
});

test('線寬與字級依圖片大小放大', () => {
  assert.equal(strokePx('thin', 800), 2);
  assert.equal(strokePx('thick', 1920), 16);
  assert.equal(fontPx('mid', 960), 24);
  assert.equal(fontPx('mid', 1920), 48);
});

test('normalizeAnn：丟棄未知類型、顏色與多餘欄位', () => {
  const out = normalizeAnn([
    { type: 'rect', x: 1, y: 2, w: 3, h: 4, color: '#dc2626', width: 4, onclick: 'x' },
    { type: 'script', x: 1 },
    { type: 'text', x: 0, y: 0, text: '  ', size: 20 },
    { type: 'text', x: 0, y: 0, text: '<b>x</b>', size: 20, color: 'red; background:url(x)' },
    { type: 'num', x: 0, y: 0, n: 500, size: 20, color: '#2563eb' },
  ]);
  assert.equal(out.length, 3);
  assert.deepEqual(Object.keys(out[0]).sort(), ['color', 'h', 'type', 'w', 'width', 'x', 'y']);
  assert.equal(out[1].color, COLORS.red);
  assert.equal(out[1].text, '<b>x</b>'); // 只畫在 canvas 上，不會當 HTML
  assert.equal(out[2].n, 99);
  assert.deepEqual(normalizeAnn('x'), []);
});

test('normalizeState 保留筆記的標註', () => {
  const s = normalizeState({ schema: 2, videos: { v: { ytId: 'dQw4w9WgXcQ', notes: [
    { id: 'a', t: 1, text: '', shotId: 's1', ann: [{ type: 'rect', x: 1, y: 1, w: 9, h: 9, color: '#dc2626', width: 4 }] },
    { id: 'b', t: 2, text: '沒有截圖', ann: [{ type: 'rect', x: 1, y: 1, w: 9, h: 9 }] },
  ] } } });
  assert.equal(s.videos.v.notes[0].ann.length, 1);
  assert.equal(s.videos.v.notes[1].ann, undefined);
});

test('drawShapes 對每種圖形呼叫繪圖指令且不出錯', () => {
  const calls = [];
  const g = new Proxy({}, {
    get: (o, k) => (k in o ? o[k] : k === 'measureText' ? () => ({ width: 40 }) : (...a) => calls.push(k)),
    set: (o, k, v) => { o[k] = v; return true; },
  });
  drawShapes(g, normalizeAnn([
    { type: 'rect', x: 0, y: 0, w: 9, h: 9 }, { type: 'ellipse', x: 0, y: 0, w: 9, h: 9 }, { type: 'hl', x: 0, y: 0, w: 9, h: 9 },
    { type: 'line', x1: 0, y1: 0, x2: 9, y2: 9 }, { type: 'arrow', x1: 0, y1: 0, x2: 30, y2: 9 },
    { type: 'text', x: 0, y: 0, text: 'A', size: 20 }, { type: 'num', x: 5, y: 5, n: 2, size: 20 },
  ]), 0);
  for (const k of ['strokeRect', 'ellipse', 'fillRect', 'lineTo', 'fill', 'fillText', 'arc', 'setLineDash']) assert.ok(calls.includes(k), k);
});
