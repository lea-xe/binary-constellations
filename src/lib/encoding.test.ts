import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeMessage,
  byteToBits,
  clampCodePoints,
  countCodePoints,
  formatBinary,
  MAX_CODE_POINTS,
} from './encoding.ts';

const ok = (s: string) => {
  const r = encodeMessage(s);
  if (!r.ok) throw new Error('expected ok for ' + JSON.stringify(s));
  return r.message;
};

test('ASCII is encoded with leading zeros', () => {
  const m = ok('Hi');
  assert.deepEqual(m.binary, ['01001000', '01101001']);
  assert.equal(formatBinary(m), '01001000 01101001');
  assert.equal(m.byteCount, 2);
  assert.equal(m.bitCount, 16);
});

test('byteToBits keeps all eight digits', () => {
  assert.equal(byteToBits(0), '00000000');
  assert.equal(byteToBits(1), '00000001');
  assert.equal(byteToBits(255), '11111111');
});

test('non-ASCII characters produce multi-byte UTF-8', () => {
  const m = ok('ä€😀');
  assert.deepEqual(Array.from(m.bytes), [0xc3, 0xa4, 0xe2, 0x82, 0xac, 0xf0, 0x9f, 0x98, 0x80]);
  assert.deepEqual(
    m.chars.map((c) => c.byteLength),
    [2, 3, 4],
  );
  assert.equal(m.codePoints, 3);
  assert.equal(m.binary[0], '11000011');
  assert.equal(m.binary[1], '10100100');
});

test('input is NFC-normalised (decomposed ä becomes composed ä)', () => {
  const decomposed = 'ä';
  const m = ok(decomposed);
  assert.equal(m.text, 'ä');
  assert.deepEqual(Array.from(m.bytes), [0xc3, 0xa4]);
});

test('spaces stay in the binary sequence', () => {
  const m = ok('a b');
  assert.deepEqual(m.binary, ['01100001', '00100000', '01100010']);
});

test('empty and whitespace-only input is rejected', () => {
  assert.deepEqual(encodeMessage(''), { ok: false, reason: 'empty' });
  assert.deepEqual(encodeMessage('   \n\t '), { ok: false, reason: 'empty' });
});

test('length limit counts code points, not UTF-16 units', () => {
  const emoji = '😀'.repeat(MAX_CODE_POINTS);
  assert.equal(countCodePoints(emoji), MAX_CODE_POINTS);
  assert.equal(encodeMessage(emoji).ok, true);
  assert.equal(encodeMessage(emoji + 'x').ok, false);
  const clamped = clampCodePoints('😀'.repeat(200));
  assert.equal(countCodePoints(clamped), MAX_CODE_POINTS);
  assert.ok(!clamped.endsWith('\ud83d'), 'never cuts a surrogate pair');
});
