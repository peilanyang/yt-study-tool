import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildExportDoc, toPrintHtml, ytLink, stamp } from '../../app/js/export.js';
import { buildDocx, zip, crc32, xmlEsc } from '../../app/js/docx.js';

const dec = new TextDecoder();

/** 讀回 stored ZIP：{ 檔名: Uint8Array } */
function unzip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = {};
  let p = 0;
  while (dv.getUint32(p, true) === 0x04034b50) {
    const size = dv.getUint32(p + 18, true), nlen = dv.getUint16(p + 26, true), xlen = dv.getUint16(p + 28, true);
    const name = dec.decode(bytes.slice(p + 30, p + 30 + nlen));
    const data = bytes.slice(p + 30 + nlen + xlen, p + 30 + nlen + xlen + size);
    assert.equal(crc32(data), dv.getUint32(p + 14, true), name + ' CRC');
    out[name] = data;
    p += 30 + nlen + xlen + size;
  }
  // 中央目錄與結尾記錄
  const end = bytes.length - 22;
  assert.equal(dv.getUint32(end, true), 0x06054b50);
  assert.equal(dv.getUint16(end + 10, true), Object.keys(out).length);
  assert.equal(dv.getUint32(end + 16, true), p, '中央目錄位置');
  return out;
}

const video = () => ({
  ytId: 'dQw4w9WgXcQ', title: 'Excel 教學', speakers: { A: '老師' },
  segs: [{ t: 0, sp: 'A', text: 'Hello', zh: '你好', para: true }, { t: 65, sp: 'A', text: 'Pivot', zh: '樞紐', para: true }],
  chapters: [{ t: 0, title: 'Intro', summary: 'start', zhTitle: '開場', zhSummary: '開始' }],
  authorChapters: [],
  article: null,
  notes: [
    { id: 'n1', t: 12, text: '重點在這裡', fmt: [{ s: 0, e: 2, u: true, c: 'r' }], shotId: 's1' },
    { id: 'n2', t: null, text: '沒有時間的筆記', shotId: null },
    { id: 'n3', t: 30, text: '', shotId: 's2' },
  ],
});
const ALL = { notes: true, shots: true, transcript: true, lang: 'bi' };
const text = (b) => b.runs.map((r) => r.text).join('');

test('ytLink 與 stamp', () => {
  assert.equal(ytLink('dQw4w9WgXcQ', 65.9), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=65s');
  assert.equal(stamp(new Date(2026, 10, 9)), '20261109');
});

test('匯出內容：標題、筆記與截圖、章節、雙語逐字稿', () => {
  const b = buildExportDoc(video(), ALL, new Date(2026, 10, 29));
  assert.equal(b[0].type, 'h1'); assert.equal(text(b[0]), 'Excel 教學');
  assert.ok(text(b[1]).includes('2026-11-29'));
  const notes = b.findIndex((x) => x.type === 'h2' && text(x) === '筆記');
  const n1 = b[notes + 1];
  assert.equal(n1.runs[0].text, '0:12'); assert.equal(n1.runs[0].link, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=12s');
  assert.deepEqual(n1.runs.slice(2), [{ text: '重點', u: true, c: 'r' }, { text: '在這裡' }]);
  assert.deepEqual(b[notes + 2], { type: 'img', shotId: 's1', alt: '0:12 的截圖' });
  assert.equal(text(b[notes + 3]), '沒有時間的筆記');
  assert.equal(text(b[notes + 4]), '0:30'); // 只有截圖的筆記：時間＋圖
  assert.equal(b[notes + 5].shotId, 's2');
  const tr = b.findIndex((x) => x.type === 'h2' && text(x).startsWith('逐字稿'));
  assert.equal(b[tr + 1].type, 'h3'); assert.equal(text(b[tr + 1]), '0:00　Intro');
  assert.equal(text(b[tr + 2]), '開場');
  assert.equal(text(b[tr + 3]), '開始');
  assert.equal(text(b[tr + 4]), '0:00　老師：Hello');
  assert.equal(b[tr + 5].style, 'zh'); assert.equal(text(b[tr + 5]), '你好');
});

test('匯出內容：只勾截圖、只中文、整篇文章版本與我的補充', () => {
  const v = video();
  let b = buildExportDoc(v, { notes: false, shots: true, transcript: false, lang: 'bi' });
  assert.equal(text(b[2]), '截圖');
  assert.ok(!b.some((x) => x.type === 'p' && text(x).includes('重點')));
  assert.equal(b.filter((x) => x.type === 'img').length, 2);

  v.article = { paras: [
    { id: 'a', kind: 'tr', t: 0, sp: 'A', text: 'Hello edited', fmt: [{ s: 6, e: 12, c: 'b' }], zh: '你好', zhFmt: [], src: [0] },
    { id: 'm', kind: 'mine', t: 0, sp: '', text: '我的想法', fmt: [], zh: '', src: [] },
  ] };
  b = buildExportDoc(v, { notes: false, shots: false, transcript: true, lang: 'z' });
  assert.equal(text(b.find((x) => x.type === 'h2')), '逐字稿（整篇文章）');
  assert.equal(text(b.find((x) => x.type === 'h3')), '0:00　開場');
  const ps = b.filter((x) => x.type === 'p').map(text);
  assert.ok(ps.includes('0:00　老師：你好'));
  assert.ok(!ps.some((t) => t.includes('Hello')));
  assert.equal(b.find((x) => x.style === 'mine').runs[0].text, '我的補充：');
  // 原文格式保留
  b = buildExportDoc(v, { notes: false, shots: false, transcript: true, lang: 'o' });
  assert.ok(b.some((x) => x.runs?.some((r) => r.text === 'edited' && r.c === 'b')));
});

test('沒翻譯時就算選「只有中文」也輸出原文', () => {
  const v = video();
  v.segs.forEach((s) => (s.zh = ''));
  const ps = buildExportDoc(v, { notes: false, shots: false, transcript: true, lang: 'z' }).filter((x) => x.type === 'p').map(text);
  assert.ok(ps.some((t) => t.endsWith('Hello')));
});

test('列印頁 HTML 跳脫文字、只接受 https 連結', () => {
  const h = toPrintHtml([
    { type: 'h1', runs: [{ text: '<script>x</script>' }] },
    { type: 'p', runs: [{ text: 'go', link: 'javascript:alert(1)' }, { text: 'ok', link: 'https://www.youtube.com/watch?v=a&t=1s', u: true, c: 'r' }] },
    { type: 'img', shotId: 's1', alt: '"x' },
    { type: 'img', shotId: 'missing' },
  ], (id) => (id === 's1' ? 'blob:http://localhost/1' : ''));
  assert.ok(!h.includes('<script>'));
  assert.ok(!h.includes('javascript:'));
  assert.ok(h.includes('<a href="https://www.youtube.com/watch?v=a&amp;t=1s"><span style="text-decoration:underline;text-decoration-color:#dc2626;color:#dc2626">ok</span></a>'));
  assert.ok(h.includes('<img src="blob:http://localhost/1" alt="&quot;x">'));
  assert.equal((h.match(/<figure>/g) || []).length, 1);
});

test('zip：可讀回、CRC 正確', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const files = unzip(zip([{ name: 'a.txt', data: 'hello' }, { name: 'b/c.bin', data: new Uint8Array([1, 2, 3]) }]));
  assert.equal(dec.decode(files['a.txt']), 'hello');
  assert.deepEqual([...files['b/c.bin']], [1, 2, 3]);
});

test('xmlEsc 去掉控制字元並跳脫', () => {
  assert.equal(xmlEsc('a<b>&"\u0001\u0008c'), 'a&lt;b&gt;&amp;&quot;c');
});

test('buildDocx：必要檔案、文字、格式、超連結、圖片', () => {
  const v = video();
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const docx = buildDocx(buildExportDoc(v, ALL), new Map([['s1', { bytes: png, w: 1920, h: 1080, ext: 'png' }]]));
  const f = unzip(docx);
  for (const k of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/_rels/document.xml.rels', 'word/media/image1.png']) assert.ok(f[k], k);
  assert.equal(Object.keys(f).filter((k) => k.startsWith('word/media/')).length, 1); // s2 沒有圖片資料就略過
  const doc = dec.decode(f['word/document.xml']);
  const rels = dec.decode(f['word/_rels/document.xml.rels']);
  assert.ok(doc.includes('<w:t xml:space="preserve">Excel 教學</w:t>'));
  assert.ok(doc.includes('<w:pStyle w:val="Heading1"/>'));
  assert.ok(doc.includes('<w:color w:val="DC2626"/><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">重點</w:t>'));
  const link = rels.match(/Id="(rId\d+)" Type="[^"]+hyperlink" Target="https:\/\/www\.youtube\.com\/watch\?v=dQw4w9WgXcQ&amp;t=12s" TargetMode="External"/);
  assert.ok(link, '時間連結');
  assert.ok(doc.includes(`<w:hyperlink r:id="${link[1]}"`));
  // 圖片寬度貼齊頁面、比例不變
  const ext = doc.match(/<wp:extent cx="(\d+)" cy="(\d+)"\/>/);
  assert.equal(Number(ext[1]), 5731510);
  assert.equal(Number(ext[2]), Math.round(5731510 * 1080 / 1920));
  assert.ok(rels.includes('Target="media/image1.png"'));
  assert.ok(dec.decode(f['word/styles.xml']).includes('w:eastAsia="Microsoft JhengHei"'));
});

test('buildDocx：換行變 <w:br/>，非 https 連結不建立超連結', () => {
  const f = unzip(buildDocx([{ type: 'p', runs: [{ text: 'a\nb' }, { text: 'x', link: 'javascript:1' }] }]));
  const doc = dec.decode(f['word/document.xml']);
  assert.ok(doc.includes('<w:br/><w:t xml:space="preserve">b</w:t>'));
  assert.ok(!doc.includes('hyperlink'));
  assert.ok(!dec.decode(f['word/_rels/document.xml.rels']).includes('javascript'));
});
