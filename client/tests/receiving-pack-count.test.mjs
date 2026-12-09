// นับเป็นลัง + เศษ (ระบบสต็อกเครื่องดื่ม 9 ธ.ค. 2569)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { packCountTotal, splitPackCount } from '../src/pages/receiving/pack-count.js';

test('pack count: cases + loose units become one base-unit total string', () => {
  assert.equal(packCountTotal({ packs: '2', loose: '3' }, 24), '51');
  assert.equal(packCountTotal({ packs: '2', loose: '' }, 24), '48');
  assert.equal(packCountTotal({ packs: '', loose: '5' }, 24), '5');
  assert.equal(packCountTotal({ packs: '0', loose: '' }, 24), '0', 'zero cases means counted nothing (ไม่มา)');
  assert.equal(packCountTotal({ packs: '', loose: '' }, 24), '', 'both empty = not counted yet');
  assert.equal(packCountTotal({ packs: '1', loose: '0.5' }, 12), '12.5');
  assert.equal(packCountTotal({ packs: '3', loose: '' }, 0.333), '1');
  assert.equal(packCountTotal({ packs: '1.', loose: '' }, 24), '24');
  assert.equal(packCountTotal({ packs: 'abc', loose: '' }, 24), 'abc', 'invalid text is passed on so the field shows an error');
  assert.equal(packCountTotal({ packs: '-1', loose: '' }, 24), '-1');
});

test('pack count: a total splits back into whole cases and the remainder', () => {
  assert.deepEqual(splitPackCount('51', 24), { packs: '2', loose: '3' });
  assert.deepEqual(splitPackCount('48', 24), { packs: '2', loose: '' });
  assert.deepEqual(splitPackCount('5', 24), { packs: '', loose: '5' });
  assert.deepEqual(splitPackCount('0', 24), { packs: '0', loose: '' });
  assert.deepEqual(splitPackCount('', 24), { packs: '', loose: '' });
  assert.deepEqual(splitPackCount(null, 24), { packs: '', loose: '' });
  assert.deepEqual(splitPackCount('12.5', 12), { packs: '1', loose: '0.5' });
  for (const total of ['1', '23', '24', '25', '100', '7.25']) {
    const parts = splitPackCount(total, 24);
    assert.equal(packCountTotal(parts, 24), String(Number(total)), `round trip ${total}`);
  }
});

test('count step renders the case field only for lines with a purchase pack, and stock purchases skip the off-order reason', async () => {
  const editor = await readFile(new URL('../src/pages/receiving/DocumentEditor.jsx', import.meta.url), 'utf8');
  assert.match(editor, /line\.pack\?\.pack_size > 1\s*\n?\s*\? <PackCountField/);
  assert.match(editor, /className=\{line\.pack\?\.pack_size > 1 \? 'ra-count-row ra-count-row-pack' : 'ra-count-row'\}/);
  const css = await readFile(new URL('../src/pages/receiving/review-a.css', import.meta.url), 'utf8');
  assert.match(css, /\.ra-count-row \.ra-pack-count \{ display:contents; \}/);
  const count = await readFile(new URL('../src/pages/receiving/receiving.css', import.meta.url), 'utf8');
  assert.match(count, /\.ra-count-row-pack \{ grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\) 64px; \}/);
  const note = await readFile(new URL('../src/pages/receiving/LineNote.jsx', import.meta.url), 'utf8');
  assert.match(note, /const asksReason = receivingOrderLinked\(\) && !line\.order_item_id && !line\.stock_purchase;/);
  assert.match(note, /\{asksReason && <label>เหตุผลของนอกใบสั่ง/);
});
