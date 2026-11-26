import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeMessage } from './encoding.ts';
import { generateConstellation, type Constellation } from './constellation.ts';

const gen = (s: string): Constellation => {
  const r = encodeMessage(s);
  if (!r.ok) throw new Error('bad input');
  return generateConstellation(r.message);
};

const signature = (m: Constellation) =>
  JSON.stringify({
    c: m.clusters.map((c) => [c.cx.toFixed(6), c.cy.toFixed(6)]),
    s: m.stars.map((s) => [s.ox.toFixed(6), s.oy.toFixed(6), s.size.toFixed(4)]),
    e: m.edges.map((e) => [e.a, e.b, e.kind]),
  });

test('one cluster per byte, eight stars per cluster', () => {
  const m = gen('Grüße, Welt');
  const bytes = new TextEncoder().encode('Grüße, Welt');
  assert.equal(m.clusters.length, bytes.length);
  assert.equal(m.stars.length, bytes.length * 8);
});

test('every star reflects its bit', () => {
  const m = gen('Every message has a sky.');
  for (const st of m.stars) {
    const c = m.clusters[st.cluster];
    const bit = (c.byte >> (7 - st.bitIndex)) & 1;
    assert.equal(st.bit, bit);
  }
  const ones = m.stars.filter((s) => s.bit === 1);
  const zeros = m.stars.filter((s) => s.bit === 0);
  const avg = (a: { size: number }[]) => a.reduce((p, s) => p + s.size, 0) / a.length;
  assert.ok(avg(ones) > avg(zeros) * 1.6, '1-bits are clearly larger');
  const maxZeroAlpha = Math.max(...zeros.map((s) => s.alpha));
  const minOneAlpha = Math.min(...ones.filter((s) => m.clusters[s.cluster].kind !== 'space').map((s) => s.alpha));
  assert.ok(minOneAlpha > maxZeroAlpha, '1-bits are always brighter than 0-bits');
});

test('bit edges only connect adjacent 1-bits of the same byte', () => {
  const m = gen('binary constellations');
  for (const e of m.edges.filter((e) => e.kind === 'bit')) {
    const a = m.stars[e.a], b = m.stars[e.b];
    assert.equal(a.cluster, b.cluster);
    assert.equal(a.bit, 1);
    assert.equal(b.bit, 1);
  }
});

test('same message reproduces the same constellation', () => {
  assert.equal(signature(gen('Hello, world')), signature(gen('Hello, world')));
  // Composed vs decomposed forms normalise to the same artwork.
  assert.equal(signature(gen('Café')), signature(gen('Café')));
});

test('different messages produce different constellations', () => {
  const a = signature(gen('love'));
  const b = signature(gen('Love'));
  const c = signature(gen('love.'));
  assert.notEqual(a, b);
  assert.notEqual(a, c);
});

test('no two edges cross', () => {
  for (const text of ['Every message has a sky.', 'the quick brown fox jumps over the lazy dog', 'Ünïcödé ✨ 星空']) {
    const m = gen(text);
    const P = (i: number) => [m.clusters[m.stars[i].cluster].cx + m.stars[i].ox, m.clusters[m.stars[i].cluster].cy + m.stars[i].oy];
    const cross = (p: number[], q: number[], r: number[]) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    for (let i = 0; i < m.edges.length; i++)
      for (let j = i + 1; j < m.edges.length; j++) {
        const e = m.edges[i], f = m.edges[j];
        if (e.a === f.a || e.a === f.b || e.b === f.a || e.b === f.b) continue;
        const [a, b, c, d] = [P(e.a), P(e.b), P(f.a), P(f.b)];
        const x = cross(c, d, a) * cross(c, d, b) < 0 && cross(a, b, c) * cross(a, b, d) < 0;
        assert.equal(x, false, `edges ${i} and ${j} cross in "${text}"`);
      }
  }
});

test('long and unusual inputs stay finite', () => {
  for (const text of ['x', '😀'.repeat(120), 'a'.repeat(120), 'line one\nline two', '!!!???...', 'a b c d e f g h i j k l m n o p q r s t u v w x y z '.repeat(2)]) {
    const m = gen(text);
    for (const c of m.clusters) {
      assert.ok(Number.isFinite(c.cx) && Number.isFinite(c.cy), text);
    }
    assert.ok(Number.isFinite(m.unit) && m.unit > 0);
    assert.ok(m.edges.length < m.stars.length, 'connections stay sparse');
  }
});
