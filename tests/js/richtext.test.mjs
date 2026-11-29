import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normFmt, runs, toggleMark, hasMark, adjustFmt, sliceFmt, concatFmt, trimRich, toHtml, fromDom, sameFmt,
} from '../../app/js/richtext.js';

test('normFmt：丟掉壞資料、限制範圍、合併相鄰相同格式', () => {
  assert.deepEqual(normFmt(null, 5), []);
  assert.deepEqual(normFmt([{ s: 0, e: 2, u: true }, { s: 2, e: 4, u: true }], 10), [{ s: 0, e: 4, u: true }]);
  assert.deepEqual(normFmt([{ s: -3, e: 99, c: 'r' }], 3), [{ s: 0, e: 3, c: 'r' }]);
  assert.deepEqual(normFmt([{ s: 0, e: 2, c: 'javascript:' }, { s: 'a', e: 1, u: true }, { s: 1, e: 1, u: true }], 5), []);
  // 重疊：拆成不重疊的範圍
  assert.deepEqual(normFmt([{ s: 0, e: 4, u: true }, { s: 2, e: 6, c: 'b' }], 6),
    [{ s: 0, e: 2, u: true }, { s: 2, e: 4, u: true, c: 'b' }, { s: 4, e: 6, c: 'b' }]);
});

test('runs：切成連續片段', () => {
  assert.deepEqual(runs('abcd', [{ s: 1, e: 3, u: true }]), [
    { text: 'a', u: false, c: null }, { text: 'bc', u: true, c: null }, { text: 'd', u: false, c: null },
  ]);
  assert.deepEqual(runs('', []), []);
});

test('toggleMark：套用、全部已有則取消、清除', () => {
  let f = toggleMark('0123456789', [], 2, 5, 'u');
  assert.deepEqual(f, [{ s: 2, e: 5, u: true }]);
  assert.ok(hasMark('0123456789', f, 2, 5, 'u'));
  f = toggleMark('0123456789', f, 3, 4, 'u'); // 全部已有 → 取消
  assert.deepEqual(f, [{ s: 2, e: 3, u: true }, { s: 4, e: 5, u: true }]);
  f = toggleMark('0123456789', f, 0, 10, 'u'); // 部分有 → 全部套用
  assert.deepEqual(f, [{ s: 0, e: 10, u: true }]);
  f = toggleMark('0123456789', f, 0, 5, 'r');
  f = toggleMark('0123456789', f, 3, 8, 'b'); // 換顏色
  assert.deepEqual(f, [{ s: 0, e: 3, u: true, c: 'r' }, { s: 3, e: 8, u: true, c: 'b' }, { s: 8, e: 10, u: true }]);
  assert.deepEqual(toggleMark('0123456789', f, 0, 10, 'clear'), []);
  assert.deepEqual(toggleMark('abc', [], 1, 1, 'u'), []); // 沒選取不動
});

test('adjustFmt：打字、刪字時格式跟著移動', () => {
  const fmt = [{ s: 2, e: 4, c: 'r' }]; // 「重要」
  assert.deepEqual(adjustFmt('這是重要的', '我說這是重要的', fmt), [{ s: 4, e: 6, c: 'r' }]);
  assert.deepEqual(adjustFmt('這是重要的', '這是重要的事', fmt), [{ s: 2, e: 4, c: 'r' }]);
  assert.deepEqual(adjustFmt('這是重要的', '這是重很要的', fmt), [{ s: 2, e: 5, c: 'r' }]); // 中間插字沿用格式
  assert.deepEqual(adjustFmt('這是重要的', '這是的', fmt), []); // 刪掉
  assert.deepEqual(adjustFmt('a', 'b', []), []);
});

test('slice / concat / trim', () => {
  assert.deepEqual(sliceFmt([{ s: 2, e: 6, u: true }], 4, 10), [{ s: 0, e: 2, u: true }]);
  assert.deepEqual(concatFmt([{ s: 0, e: 1, u: true }], 5, [{ s: 0, e: 2, c: 'b' }]), [{ s: 0, e: 1, u: true }, { s: 5, e: 7, c: 'b' }]);
  assert.deepEqual(trimRich('  ab cd ', [{ s: 2, e: 4, u: true }]), { text: 'ab cd', fmt: [{ s: 0, e: 2, u: true }] });
  assert.ok(sameFmt(undefined, []));
});

test('toHtml 一律跳脫文字，只產生自己的 class', () => {
  const h = toHtml('<img src=x onerror=1>\n重點', [{ s: 0, e: 4, u: true }, { s: 22, e: 24, c: 'r' }]);
  assert.ok(!h.includes('<img'));
  assert.ok(h.startsWith('<span class="fu">&lt;img</span>'));
  assert.ok(h.includes('<br>'));
  assert.ok(h.endsWith('<span class="fr">重點</span>'));
  assert.equal(toHtml('a\n', []), 'a<br><br>');
});

// 用簡單物件模擬 DOM 節點
const T = (t) => ({ nodeType: 3, nodeValue: t });
const E = (name, cls, ...kids) => ({ nodeType: 1, nodeName: name, className: cls, childNodes: kids });

test('fromDom：讀回文字與格式，認得 fu/fr/fb、u、br、div', () => {
  const root = E('DIV', '', T('前'), E('SPAN', 'fu fr', T('紅底')), E('BR', ''), E('U', '', T('u')), E('B', '', T('粗')), E('SPAN', 'evil', T('x')));
  assert.deepEqual(fromDom(root), { text: '前紅底\nu粗x', fmt: [{ s: 1, e: 3, u: true, c: 'r' }, { s: 4, e: 5, u: true }] });
  // 最後一個 <br> 是瀏覽器佔位，不算
  assert.equal(fromDom(E('DIV', '', T('a'), E('BR', ''))).text, 'a');
  assert.equal(fromDom(E('DIV', '', T('a'), E('BR', '')), false).text, 'a\n');
  // 按 Enter 產生的 <div> 視為換行
  assert.equal(fromDom(E('DIV', '', T('a'), E('DIV', '', T('b')))).text, 'a\nb');
});

test('toHtml → fromDom 來回一致', () => {
  const text = 'ab\ncd\n', fmt = [{ s: 1, e: 4, u: true, c: 'b' }];
  // 把 toHtml 的結果轉回節點：只會有 span、br、文字
  const html = toHtml(text, fmt);
  const kids = [];
  for (const m of html.matchAll(/<span class="([^"]+)">(.*?)<\/span>|<br>|([^<]+)/g)) {
    if (m[1]) kids.push(E('SPAN', m[1], ...m[2].split('<br>').flatMap((t, i) => (i ? [E('BR', ''), T(t)] : [T(t)])).filter((n) => n.nodeType === 1 || n.nodeValue)));
    else if (m[0] === '<br>') kids.push(E('BR', ''));
    else kids.push(T(m[3]));
  }
  assert.deepEqual(fromDom(E('DIV', '', ...kids)), { text, fmt });
});
