// 截圖標註（F8）的純函式：圖形資料、產生、點選、移動、繪製。畫面操作在 annotateView.js。
'use strict';

export const COLORS = { red: '#dc2626', orange: '#ea580c', yellow: '#facc15', green: '#16a34a', blue: '#2563eb' };
export const COLOR_NAMES = { red: '紅色', orange: '橘色', yellow: '黃色', green: '綠色', blue: '藍色' };
export const WIDTHS = { thin: 1, mid: 2, thick: 4 }; // 細 / 中 / 粗 的倍數
const TYPES = ['rect', 'ellipse', 'line', 'arrow', 'text', 'hl', 'num'];
const HEX = Object.values(COLORS);

/** 依圖片寬度換算的比例：寬 960 px 的圖為 1，小圖不低於 1 */
export function scaleOf(imgW) { return Math.max(1, (Number(imgW) || 0) / 960); }

/** 線寬（原圖像素） */
export function strokePx(level, imgW) { return Math.round(2 * (WIDTHS[level] || WIDTHS.mid) * scaleOf(imgW)); }

/** 文字大小（原圖像素） */
export function fontPx(level, imgW) { return Math.round({ thin: 18, mid: 24, thick: 34 }[level] * scaleOf(imgW)) || Math.round(24 * scaleOf(imgW)); }

const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 10) / 10 : d);

/** 讀入時只接受預期的欄位與數值（資安規範 3.6） */
export function normalizeAnn(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const a of list.slice(0, 500)) {
    if (!a || !TYPES.includes(a.type)) continue;
    const color = HEX.includes(a.color) ? a.color : COLORS.red;
    const width = Math.min(200, Math.max(1, num(a.width, 4)));
    if (a.type === 'line' || a.type === 'arrow') out.push({ type: a.type, x1: num(a.x1), y1: num(a.y1), x2: num(a.x2), y2: num(a.y2), color, width });
    else if (a.type === 'text') {
      const text = String(a.text ?? '').slice(0, 300);
      if (text.trim()) out.push({ type: 'text', x: num(a.x), y: num(a.y), text, size: Math.min(400, Math.max(8, num(a.size, 24))), color });
    } else if (a.type === 'num') out.push({ type: 'num', x: num(a.x), y: num(a.y), n: Math.min(99, Math.max(1, Math.round(num(a.n, 1)))), size: Math.min(400, Math.max(8, num(a.size, 24))), color });
    else out.push({ type: a.type, x: num(a.x), y: num(a.y), w: Math.max(0, num(a.w)), h: Math.max(0, num(a.h)), color, width });
  }
  return out;
}

/** 下一個數字標號 */
export function nextNum(shapes) {
  return shapes.reduce((m, s) => (s.type === 'num' ? Math.max(m, s.n) : m), 0) + 1;
}

/**
 * 依拖曳起點與終點產生圖形。太小的拖曳（誤點）回 null。
 * @param {string} tool rect / ellipse / hl / line / arrow
 * @param {{x:number,y:number}} p0
 * @param {{x:number,y:number}} p1
 * @param {{color:string,width:number}} style
 * @param {boolean} [shift] 線條按住 Shift 只畫水平或垂直
 */
export function shapeFromDrag(tool, p0, p1, style, shift = false) {
  const min = 3;
  if (tool === 'line' || tool === 'arrow') {
    let { x, y } = p1;
    if (shift) { if (Math.abs(x - p0.x) >= Math.abs(y - p0.y)) y = p0.y; else x = p0.x; }
    if (Math.hypot(x - p0.x, y - p0.y) < min) return null;
    return { type: tool, x1: num(p0.x), y1: num(p0.y), x2: num(x), y2: num(y), color: style.color, width: style.width };
  }
  const x = Math.min(p0.x, p1.x), y = Math.min(p0.y, p1.y), w = Math.abs(p1.x - p0.x), h = Math.abs(p1.y - p0.y);
  if (w < min && h < min) return null;
  return { type: tool, x: num(x), y: num(y), w: num(w), h: num(h), color: style.color, width: style.width };
}

/** 圖形的外框（給點選與選取框用） */
export function bounds(s, measure = defaultMeasure) {
  if (s.type === 'line' || s.type === 'arrow') return { x: Math.min(s.x1, s.x2), y: Math.min(s.y1, s.y2), w: Math.abs(s.x2 - s.x1), h: Math.abs(s.y2 - s.y1) };
  if (s.type === 'text') { const w = measure(s.text, s.size) + s.size * 0.6; return { x: s.x, y: s.y, w, h: s.size * 1.5 }; }
  if (s.type === 'num') { const r = s.size * 0.75; return { x: s.x - r, y: s.y - r, w: r * 2, h: r * 2 }; }
  return { x: s.x, y: s.y, w: s.w, h: s.h };
}
function defaultMeasure(text, size) { return [...text].reduce((w, c) => w + (c.charCodeAt(0) > 255 ? size : size * 0.55), 0); }

function distToSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2)) : 0;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/** 點 (x, y) 碰到哪個圖形，回傳索引（上層優先），沒有回 -1 */
export function hitTest(shapes, x, y, tol = 6, measure = defaultMeasure) {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    const t = tol + (s.width || 0) / 2;
    if (s.type === 'line' || s.type === 'arrow') { if (distToSeg(x, y, s.x1, s.y1, s.x2, s.y2) <= t) return i; continue; }
    if (s.type === 'rect') {
      const inX = x >= s.x - t && x <= s.x + s.w + t, inY = y >= s.y - t && y <= s.y + s.h + t;
      const nearEdge = Math.min(Math.abs(x - s.x), Math.abs(x - s.x - s.w)) <= t || Math.min(Math.abs(y - s.y), Math.abs(y - s.y - s.h)) <= t;
      if (inX && inY && nearEdge) return i;
      continue;
    }
    if (s.type === 'ellipse') {
      const rx = s.w / 2, ry = s.h / 2, cx = s.x + rx, cy = s.y + ry;
      if (rx < 1 || ry < 1) continue;
      const d = Math.hypot((x - cx) / rx, (y - cy) / ry); // 1 = 在橢圓線上
      if (Math.abs(d - 1) * Math.min(rx, ry) <= t) return i;
      continue;
    }
    const b = bounds(s, measure); // hl、text、num：整塊都可點
    if (x >= b.x - tol && x <= b.x + b.w + tol && y >= b.y - tol && y <= b.y + b.h + tol) return i;
  }
  return -1;
}

/** 移動圖形（回傳新物件） */
export function moveShape(s, dx, dy) {
  if (s.type === 'line' || s.type === 'arrow') return { ...s, x1: num(s.x1 + dx), y1: num(s.y1 + dy), x2: num(s.x2 + dx), y2: num(s.y2 + dy) };
  return { ...s, x: num(s.x + dx), y: num(s.y + dy) };
}

/** 箭頭頭部的三個點 */
export function arrowHead(s) {
  const ang = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
  const len = Math.max(10, s.width * 3.5);
  const a1 = ang + Math.PI * 0.85, a2 = ang - Math.PI * 0.85;
  return [[s.x2, s.y2], [s.x2 + len * Math.cos(a1), s.y2 + len * Math.sin(a1)], [s.x2 + len * Math.cos(a2), s.y2 + len * Math.sin(a2)]];
}

const FONT = '"Noto Sans TC", "Microsoft JhengHei", system-ui, sans-serif';

/** 把圖形畫到 canvas 2D context 上（座標為原圖像素） */
export function drawShapes(g, shapes, selected = -1) {
  for (const [i, s] of shapes.entries()) {
    g.save();
    g.strokeStyle = s.color; g.fillStyle = s.color; g.lineWidth = s.width || 4;
    g.lineCap = 'round'; g.lineJoin = 'round';
    if (s.type === 'rect') g.strokeRect(s.x, s.y, s.w, s.h);
    else if (s.type === 'ellipse') { g.beginPath(); g.ellipse(s.x + s.w / 2, s.y + s.h / 2, s.w / 2, s.h / 2, 0, 0, Math.PI * 2); g.stroke(); }
    else if (s.type === 'hl') { g.globalAlpha = 0.35; g.fillRect(s.x, s.y, s.w, s.h); }
    else if (s.type === 'line' || s.type === 'arrow') {
      const [, p1, p2] = s.type === 'arrow' ? arrowHead(s) : [];
      g.beginPath(); g.moveTo(s.x1, s.y1);
      if (s.type === 'arrow') {
        // 線畫到箭頭底部中點，避免線頭從尖端凸出
        g.lineTo((p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2); g.stroke();
        g.beginPath(); g.moveTo(s.x2, s.y2); g.lineTo(p1[0], p1[1]); g.lineTo(p2[0], p2[1]); g.closePath(); g.fill();
      } else { g.lineTo(s.x2, s.y2); g.stroke(); }
    } else if (s.type === 'text') {
      g.font = `700 ${s.size}px ${FONT}`; g.textBaseline = 'top';
      const w = g.measureText(s.text).width, pad = s.size * 0.3;
      g.fillStyle = '#ffffff'; g.globalAlpha = 0.92;
      g.fillRect(s.x, s.y, w + pad * 2, s.size * 1.5);
      g.globalAlpha = 1; g.lineWidth = Math.max(2, s.size / 12); g.strokeRect(s.x, s.y, w + pad * 2, s.size * 1.5);
      g.fillStyle = s.color; g.fillText(s.text, s.x + pad, s.y + s.size * 0.25);
    } else if (s.type === 'num') {
      const r = s.size * 0.75;
      g.beginPath(); g.arc(s.x, s.y, r, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#ffffff'; g.font = `700 ${s.size}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(s.n), s.x, s.y + s.size * 0.05);
    }
    g.restore();
    if (i === selected) {
      const b = bounds(s, (t, size) => { g.font = `700 ${size}px ${FONT}`; return g.measureText(t).width; });
      const pad = 6 + (s.width || 0) / 2;
      g.save(); g.setLineDash([8, 6]); g.lineWidth = 2; g.strokeStyle = '#0ea5e9';
      g.strokeRect(b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2); g.restore();
    }
  }
}

/** 文字寬度量測（用 canvas），給 hitTest 用 */
export function canvasMeasure(g) {
  return (t, size) => { g.save(); g.font = `700 ${size}px ${FONT}`; const w = g.measureText(t).width; g.restore(); return w; };
}
