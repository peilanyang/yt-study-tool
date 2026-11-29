// 自製 .docx 產生器（F9、ADR-9）：把匯出區塊轉成 Word 文件。只做用得到的格式，不用外部套件。
// .docx = ZIP（這裡用不壓縮的 stored 格式）＋ WordprocessingML XML。純函式。
'use strict';

const enc = new TextEncoder();

/* ---------- ZIP ---------- */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * 打包成 ZIP（stored，不壓縮；圖片本來就壓縮過，XML 很小）。
 * @param {{name:string, data:Uint8Array|string}[]} files
 */
export function zip(files) {
  const parts = [], central = [];
  let offset = 0;
  const u16 = (v) => [v & 0xff, (v >>> 8) & 0xff];
  const u32 = (v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
  // 固定的 DOS 時間 1980-01-01 00:00，讓同樣內容產生同樣的檔案
  const time = 0, date = (0 << 9) | (1 << 5) | 1;
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
    const crc = crc32(data);
    const common = [...u16(20), ...u16(0x0800), ...u16(0), ...u16(time), ...u16(date), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length)];
    const local = new Uint8Array([...u32(0x04034b50), ...common, ...u16(0), ...name]);
    parts.push(local, data);
    central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...common, ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...name]));
    offset += local.length + data.length;
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cdSize), ...u32(offset), ...u16(0)]);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let p = 0;
  for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}

/* ---------- Word XML ---------- */
/** XML 跳脫，並去掉 XML 不允許的控制字元 */
export function xmlEsc(s) {
  return String(s ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
    .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

const COLOR = { r: 'DC2626', b: '2563EB', gray: '5F656B', green: '15803D' };
const PAGE_W_EMU = 5731510; // A4 寬 11906 twip 減左右邊界各 1440 twip，換成 EMU（1 twip = 635 EMU）
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';

function runXml(r) {
  const pr = [r.b ? '<w:b/><w:bCs/>' : '', r.i ? '<w:i/><w:iCs/>' : '', r.c && COLOR[r.c] ? `<w:color w:val="${COLOR[r.c]}"/>` : (r.link ? '<w:color w:val="9A3412"/>' : ''),
    r.u || r.link ? '<w:u w:val="single"/>' : ''].join('');
  const rPr = pr ? `<w:rPr>${pr}</w:rPr>` : '';
  return String(r.text).split('\n').map((line, i) => `<w:r>${rPr}${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${xmlEsc(line)}</w:t></w:r>`).join('');
}

/**
 * @param {object[]} blocks buildExportDoc 的結果
 * @param {Map<string,{bytes:Uint8Array, w:number, h:number, ext:'png'|'jpeg'}>} images
 * @returns {Uint8Array} .docx 檔內容
 */
export function buildDocx(blocks, images = new Map()) {
  const rels = [];
  const media = [];
  const linkIds = new Map();
  const relId = () => `rId${rels.length + 10}`;
  const body = [];
  let pic = 0;
  for (const b of blocks) {
    if (b.type === 'img') {
      const im = images.get(b.shotId);
      if (!im) continue;
      pic++;
      const id = relId();
      const file = `image${pic}.${im.ext === 'jpeg' ? 'jpeg' : 'png'}`;
      rels.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${file}"/>`);
      media.push({ name: `word/media/${file}`, data: im.bytes });
      const cx = Math.min(PAGE_W_EMU, Math.round(im.w * 9525)); // 96 dpi：1 px = 9525 EMU
      const cy = Math.round(cx * (im.h / im.w));
      body.push(`<w:p><w:pPr><w:keepLines/><w:spacing w:after="200"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${pic}" name="${xmlEsc(`Picture ${pic}`)}" descr="${xmlEsc(b.alt || '')}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${pic}" name="${file}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`);
      continue;
    }
    const style = { h1: 'Title', h2: 'Heading1', h3: 'Heading2' }[b.type];
    const pPr = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>`
      : b.style === 'mine' ? '<w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F0FDF4"/><w:ind w:left="200" w:right="200"/></w:pPr>'
        : b.style === 'zh' ? '<w:pPr><w:spacing w:before="0"/></w:pPr>' : '';
    const runsXml = b.runs.map((r) => {
      if (!r.link || !/^https:\/\//.test(r.link)) return runXml(r);
      if (!linkIds.has(r.link)) {
        const id = relId();
        linkIds.set(r.link, id);
        rels.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xmlEsc(r.link)}" TargetMode="External"/>`);
      }
      return `<w:hyperlink r:id="${linkIds.get(r.link)}" w:history="1">${runXml(r)}</w:hyperlink>`;
    }).join('');
    body.push(`<w:p>${pPr}${runsXml}</w:p>`);
  }

  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${NS}><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;

  const font = '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft JhengHei" w:cs="Calibri"/>';
  const heading = (id, name, size, color, before) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${before}" w:after="120"/><w:outlineLvl w:val="${id === 'Title' ? 0 : id === 'Heading1' ? 0 : 1}"/></w:pPr><w:rPr><w:b/><w:bCs/><w:color w:val="${color}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr>${font}<w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US" w:eastAsia="zh-TW"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${heading('Title', 'Title', 36, '1F2328', 0)}${heading('Heading1', 'heading 1', 30, '9A3412', 360)}${heading('Heading2', 'heading 2', 26, '1F2328', 240)}</w:styles>`;

  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${rels.join('')}</Relationships>`;
  const types = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;

  return zip([
    { name: '[Content_Types].xml', data: types },
    { name: '_rels/.rels', data: rootRels },
    { name: 'word/document.xml', data: document },
    { name: 'word/styles.xml', data: styles },
    { name: 'word/_rels/document.xml.rels', data: docRels },
    ...media,
  ]);
}
