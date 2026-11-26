/**
 * The generative grammar.
 *
 *   message ─NFC→ UTF-8 bytes ─→ one cluster per byte ─→ one star per bit
 *
 * • Every byte becomes a cluster of exactly 8 stars, read MSB → LSB.
 * • A 1-bit is a bright star (larger when it belongs to a longer run of 1s);
 *   a 0-bit is a faint point of dust that rewards close inspection.
 * • The byte's own value shapes its cluster: the leading bits choose the
 *   geometry family (ASCII letter / digit-or-mark / separator / UTF-8 lead /
 *   UTF-8 continuation), the low bits set rotation, curvature and spread.
 * • Adjacent 1-bits inside a byte are joined by a line, so every byte draws
 *   its own small glyph of light.
 * • Inside a word, the brightest star of each byte ("anchor") joins a
 *   minimum spanning tree; a tree edge is only drawn when the two bytes share
 *   at least one of their five low bits.
 * • Between words, a few faint dashed bridges appear when the bytes on either
 *   side of the space have an even Hamming distance.
 * • Spaces and line breaks open wider gaps in the path; the space byte
 *   (00100000) itself survives as a single lone marker star.
 *
 * The seed (hashed from the normalised text) only adds controlled spatial
 * variation – path shape, jitter, twinkle phase. Identical text ⇒ identical sky.
 */
import type { EncodedMessage } from './encoding.ts';
import { popcount8, byteToBits, visibleChar } from './encoding.ts';
import { createRng, hash128, type Rng } from './random.ts';
import { TAU, clamp, lerp, segmentsCross } from './geometry.ts';

export type ClusterKind = 'letter' | 'ring' | 'space' | 'lead' | 'cont';
/** 0 = ivory, 1 = lavender, 2 = icy blue */
export type Tone = 0 | 1 | 2;

export interface Star {
  cluster: number;
  bitIndex: number; // 0 = most significant bit
  bit: 0 | 1;
  /** Offset from the cluster centre, canonical units. */
  ox: number;
  oy: number;
  /** Relative radius (1 ≈ a typical bright star). */
  size: number;
  /** Base opacity 0–1. */
  alpha: number;
  tone: Tone;
  /** Halo strength 0 (none) – 1. */
  halo: number;
  twinkle: boolean;
  phase: number;
  speed: number;
  degree: number;
}

export interface Cluster {
  index: number;
  byte: number;
  charIndex: number;
  wordIndex: number; // −1 for separators
  kind: ClusterKind;
  cx: number;
  cy: number;
  spread: number;
  starStart: number;
  anchor: number; // global star index or −1
}

export type EdgeKind = 'bit' | 'word' | 'bridge';

export interface Edge {
  a: number;
  b: number;
  kind: EdgeKind;
  alpha: number;
  width: number;
  /** 0–1, when the edge starts drawing during the formation sequence. */
  order: number;
}

export interface Annotation {
  star: number;
  text: string;
  /** Unit direction in which the label is pushed away from the star. */
  dx: number;
  dy: number;
}

export interface Constellation {
  text: string;
  seed: string;
  clusters: Cluster[];
  stars: Star[];
  edges: Edge[];
  annotations: Annotation[];
  /** Canonical distance between neighbouring bytes. */
  unit: number;
  /** Largest cluster radius. */
  extent: number;
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
}

// ───────────────────────────────────────────────────────────── classification

const isUpper = (b: number) => b >= 0x41 && b <= 0x5a;
const isLower = (b: number) => b >= 0x61 && b <= 0x7a;
const isDigit = (b: number) => b >= 0x30 && b <= 0x39;

export function classifyByte(b: number): ClusterKind {
  if (b <= 0x20 || b === 0x7f) return 'space';
  if (b < 0x80) return isUpper(b) || isLower(b) ? 'letter' : 'ring';
  if (b < 0xc0) return 'cont'; // 10xxxxxx
  return 'lead'; // 11xxxxxx
}

/** Spacing weight before a byte along the path – this is how word boundaries breathe. */
function gapBefore(b: number, prev: number | undefined): number {
  if (prev === undefined) return 0;
  const k = classifyByte(b);
  const pk = classifyByte(prev);
  if (k === 'cont') return 0.5; // bytes of one character huddle together
  if (b === 0x0a || prev === 0x0a) return 2.6;
  if (k === 'space' || pk === 'space') return 1.75;
  if (k === 'ring' && !isDigit(b)) return 1.2;
  return 1;
}

// ──────────────────────────────────────────────────────────────── the path

interface Path {
  at(s: number): { x: number; y: number; tx: number; ty: number };
  length: number;
}

function makeArmPath(weight: number, armAngle: number, shared: PathShape): Path {
  const SAMPLES = 900;
  const pts: number[] = [];
  const cum: number[] = [0];
  const fn = (u: number) => {
    const th = shared.theta0 + armAngle + shared.dir * shared.span * u;
    const r =
      shared.r0 +
      (shared.r1 - shared.r0) * Math.pow(u, shared.pow) +
      shared.wobA * Math.sin(TAU * shared.wobF * u + shared.wobP);
    return {
      x: Math.cos(th) * r * shared.squash + shared.drift * (u - 0.5) * Math.cos(shared.driftA),
      y: Math.sin(th) * r + shared.drift * (u - 0.5) * Math.sin(shared.driftA),
    };
  };
  // Only use the part of the curve this arm needs.
  const uEnd = clamp(weight / shared.maxWeight, 0.05, 1);
  let prev = fn(0);
  pts.push(prev.x, prev.y);
  for (let i = 1; i <= SAMPLES; i++) {
    const p = fn((i / SAMPLES) * uEnd);
    cum.push(cum[i - 1] + Math.hypot(p.x - prev.x, p.y - prev.y));
    pts.push(p.x, p.y);
    prev = p;
  }
  const length = cum[SAMPLES];
  return {
    length,
    at(s: number) {
      const target = clamp(s, 0, length);
      let lo = 0,
        hi = SAMPLES;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] < target) lo = mid;
        else hi = mid;
      }
      const seg = cum[hi] - cum[lo] || 1e-9;
      const t = (target - cum[lo]) / seg;
      const x0 = pts[lo * 2], y0 = pts[lo * 2 + 1], x1 = pts[hi * 2], y1 = pts[hi * 2 + 1];
      const len = Math.hypot(x1 - x0, y1 - y0) || 1e-9;
      return { x: lerp(x0, x1, t), y: lerp(y0, y1, t), tx: (x1 - x0) / len, ty: (y1 - y0) / len };
    },
  };
}

interface PathShape {
  theta0: number;
  dir: number;
  span: number;
  r0: number;
  r1: number;
  pow: number;
  wobA: number;
  wobF: number;
  wobP: number;
  drift: number;
  driftA: number;
  squash: number;
  maxWeight: number;
}

function makeShape(rng: Rng, maxWeight: number, arms: number): PathShape {
  // Short messages sweep as a single arc; longer ones curl into a spiral.
  const span =
    Math.PI * clamp(0.55 + 0.62 * Math.log2(1 + maxWeight / 4), 0.55, arms > 1 ? 2.6 : 3.4);
  const spiral = span > 1.35 * Math.PI;
  return {
    theta0: rng.range(0, TAU),
    dir: rng.sign(),
    span,
    r0: spiral ? rng.range(0.12, 0.26) : rng.range(0.75, 1.05),
    r1: spiral ? 1 : rng.range(0.8, 1.25),
    pow: spiral ? rng.range(0.8, 1.05) : 1,
    wobA: rng.range(0.025, 0.07) * (spiral ? 1 : 1.8),
    wobF: rng.range(0.5, 1.6),
    wobP: rng.range(0, TAU),
    drift: spiral ? rng.range(0, 0.12) : rng.range(0.25, 0.6),
    driftA: rng.range(0, TAU),
    squash: rng.range(0.9, 1.12),
    maxWeight,
  };
}

// ──────────────────────────────────────────────────────── cluster geometry

/** Local positions (in units of the cluster radius) for the 8 bits of a byte. */
function clusterShape(kind: ClusterKind, byte: number, bits: number[], rng: Rng): [number, number][] {
  const out: [number, number][] = [];
  switch (kind) {
    case 'letter': {
      // A short stroke whose curvature comes from bits 2–4; the 1s lift
      // off one side of the stroke and the 0s sink to the other.
      const curve = ((((byte >> 2) & 7) / 7) * 2 - 1) * 0.95;
      const lift = 0.2 + 0.12 * ((byte & 3) / 3);
      for (let i = 0; i < 8; i++) {
        const t = (i - 3.5) / 3.5;
        const side = bits[i] ? 1 : -0.55;
        out.push([
          t + rng.gauss() * 0.04,
          curve * (t * t - 0.4) * 0.65 + side * lift + rng.gauss() * 0.05,
        ]);
      }
      break;
    }
    case 'ring': {
      // Digits and marks: a small ring; 1s sit on the outer rim.
      const open = 0.75 + 0.25 * ((byte & 7) / 7); // how closed the ring is
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU * open + rng.gauss() * 0.06;
        const r = (bits[i] ? 0.78 : 0.5) * (0.92 + rng.next() * 0.16);
        out.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
      break;
    }
    case 'space': {
      // A collapsed knot of dust; its single 1-bit becomes a lone marker.
      for (let i = 0; i < 8; i++) {
        const a = i * 2.39996 + rng.next() * 0.3;
        const r = 0.35 * Math.sqrt((i + 0.5) / 8);
        out.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
      break;
    }
    case 'lead': {
      // UTF-8 lead byte (11xxxxxx): two spokes opening from a common origin.
      const open = 0.6 + ((byte & 0x1f) / 31) * 1.6;
      for (let i = 0; i < 8; i++) {
        const arm = i < 4 ? 0 : 1;
        const d = ((i % 4) + 1) / 4;
        const a = arm ? open : 0;
        out.push([Math.cos(a) * d * 0.95 - 0.35, Math.sin(a) * d * 0.95 + rng.gauss() * 0.04]);
      }
      break;
    }
    case 'cont': {
      // UTF-8 continuation byte (10xxxxxx): a tight phyllotaxis spiral.
      const twist = 2.39996 + ((byte & 0x3f) / 63 - 0.5) * 0.5;
      for (let i = 0; i < 8; i++) {
        const a = i * twist;
        const r = 0.9 * Math.sqrt((i + 0.6) / 8);
        out.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
      break;
    }
  }
  return out;
}

// ────────────────────────────────────────────────────────────── generation

export function generateConstellation(msg: EncodedMessage): Constellation {
  const seed = msg.text;
  const rng = createRng(hash128('constellation:' + seed));
  const bytes = Array.from(msg.bytes);
  const n = bytes.length;

  // byte → character index
  const charOf = new Int32Array(n);
  msg.chars.forEach((c, ci) => {
    for (let k = 0; k < c.byteLength; k++) charOf[c.byteStart + k] = ci;
  });

  // words: maximal runs of non-separator bytes
  const wordOf = new Int32Array(n).fill(-1);
  let w = -1;
  let inWord = false;
  for (let i = 0; i < n; i++) {
    if (classifyByte(bytes[i]) === 'space') {
      inWord = false;
    } else {
      if (!inWord) w++;
      inWord = true;
      wordOf[i] = w;
    }
  }
  const wordCount = w + 1;

  // cumulative path weight
  const s = new Float64Array(n);
  for (let i = 1; i < n; i++) s[i] = s[i - 1] + gapBefore(bytes[i], bytes[i - 1]);
  const total = n > 0 ? s[n - 1] : 0;

  // long messages split into two arms at the word gap closest to the middle
  const arms = total > 64 ? 2 : 1;
  let split = n;
  if (arms === 2) {
    let best = Infinity;
    for (let i = 1; i < n; i++) {
      if (classifyByte(bytes[i - 1]) === 'space' && classifyByte(bytes[i]) !== 'space') {
        const d = Math.abs(s[i] - total / 2);
        if (d < best) {
          best = d;
          split = i;
        }
      }
    }
    if (split === n) split = Math.floor(n / 2);
  }
  const armStart = [0, split];
  const armWeight = arms === 2 ? [s[split - 1], total - s[split]] : [total];
  const maxWeight = Math.max(...armWeight, 0.0001);
  const shape = makeShape(rng, maxWeight, arms);
  const armTurn = arms === 2 ? Math.PI + rng.range(-0.25, 0.25) : 0;
  const paths = armWeight.map((wgt, k) => makeArmPath(Math.max(wgt, 0.0001), k * armTurn, shape));
  const unit = n <= 1 ? 0.5 : paths[0].length / Math.max(armWeight[0], 0.0001);

  const clusters: Cluster[] = [];
  const stars: Star[] = [];

  for (let i = 0; i < n; i++) {
    const b = bytes[i];
    const kind = classifyByte(b);
    const arm = i >= split ? 1 : 0;
    const local = s[i] - (arm ? s[armStart[1]] : 0);
    const path = paths[arm];

    let cx = 0,
      cy = 0,
      tx = 1,
      ty = 0;
    if (n > 1) {
      const p = path.at(local * unit);
      cx = p.x;
      cy = p.y;
      tx = p.tx;
      ty = p.ty;
      // drift away from the path line – organic, but bounded
      const off = clamp(rng.gauss() * 0.16, -0.38, 0.38) * unit;
      cx += -ty * off;
      cy += tx * off;
    }
    const tangent = Math.atan2(ty, tx);

    const bits = byteToBits(b).split('').map(Number);
    const ones = popcount8(b);
    const spreadMul = kind === 'cont' ? 0.34 : kind === 'space' ? 0.3 : 0.42 + 0.14 * (ones / 8);
    const spread = unit * spreadMul * rng.range(0.9, 1.1);
    // low five bits rotate the cluster relative to the path
    const rot = tangent + (((b & 0x1f) / 31) - 0.5) * Math.PI * 0.9 + rng.gauss() * 0.12;
    const cos = Math.cos(rot),
      sin = Math.sin(rot);

    const local8 = clusterShape(kind, b, bits, rng);
    const starStart = stars.length;
    const nonAscii = b >= 0x80;
    const isMark = kind === 'ring' && !isDigit(b);

    for (let bi = 0; bi < 8; bi++) {
      const [lx, ly] = local8[bi];
      const bit = bits[bi] as 0 | 1;
      // run of consecutive 1s containing this bit
      let run = 0;
      if (bit) {
        let l = bi,
          r = bi;
        while (l > 0 && bits[l - 1]) l--;
        while (r < 7 && bits[r + 1]) r++;
        run = r - l + 1;
      }
      let size: number, alpha: number;
      if (bit) {
        size = 0.95 + 0.26 * (run - 1) + rng.next() * 0.35;
        alpha = clamp(0.7 + 0.07 * run + rng.next() * 0.12, 0, 1);
        if (kind === 'space') {
          size = 0.75;
          alpha = 0.5;
        }
      } else {
        size = 0.42 + rng.next() * 0.2;
        alpha = 0.13 + rng.next() * 0.13;
      }
      const tone: Tone = bit ? (nonAscii ? 1 : isMark ? 2 : 0) : 0;
      stars.push({
        cluster: i,
        bitIndex: bi,
        bit,
        ox: (lx * cos - ly * sin) * spread,
        oy: (lx * sin + ly * cos) * spread,
        size,
        alpha,
        tone,
        halo: 0,
        twinkle: rng.chance(bit ? 0.11 : 0.04),
        phase: rng.range(0, TAU),
        speed: rng.range(0.22, 0.6),
        degree: 0,
      });
    }

    // anchor: the most prominent 1-bit, ties broken by closeness to centre
    let anchor = -1;
    let bestScore = -Infinity;
    for (let bi = 0; bi < 8; bi++) {
      const st = stars[starStart + bi];
      if (!st.bit) continue;
      const score = st.size - Math.hypot(st.ox, st.oy) / (spread || 1) * 0.3;
      if (score > bestScore) {
        bestScore = score;
        anchor = starStart + bi;
      }
    }
    // Capitals and word starts carry a slightly brighter anchor.
    const wordStart = wordOf[i] >= 0 && (i === 0 || wordOf[i - 1] !== wordOf[i]);
    if (anchor >= 0 && (isUpper(b) || wordStart) && kind !== 'space') {
      stars[anchor].size *= 1.22;
      stars[anchor].alpha = Math.min(1, stars[anchor].alpha + 0.1);
    }

    clusters.push({
      index: i,
      byte: b,
      charIndex: charOf[i],
      wordIndex: wordOf[i],
      kind,
      cx,
      cy,
      spread,
      starStart,
      anchor: kind === 'space' ? -1 : anchor,
    });
  }

  // ─────────────────────────────── connections
  const X = (si: number) => clusters[stars[si].cluster].cx + stars[si].ox;
  const Y = (si: number) => clusters[stars[si].cluster].cy + stars[si].oy;

  const accepted: Edge[] = [];
  const tryAdd = (a: number, b: number, kind: EdgeKind, alpha: number, width: number) => {
    const ax = X(a), ay = Y(a), bx = X(b), by = Y(b);
    for (const e of accepted) {
      if (e.a === a || e.a === b || e.b === a || e.b === b) continue;
      if (segmentsCross(ax, ay, bx, by, X(e.a), Y(e.a), X(e.b), Y(e.b))) return false;
    }
    accepted.push({ a, b, kind, alpha, width, order: 0 });
    stars[a].degree++;
    stars[b].degree++;
    return true;
  };

  // (1) bit adjacency: neighbouring 1s within a byte are joined
  for (const c of clusters) {
    if (c.kind === 'space') continue;
    for (let bi = 0; bi < 7; bi++) {
      const a = c.starStart + bi;
      if (stars[a].bit && stars[a + 1].bit) {
        if (c.kind === 'lead' && bi === 3) continue; // spokes stay separate
        tryAdd(a, a + 1, 'bit', 0.38 + rng.next() * 0.14, 0.7);
      }
    }
    if (c.kind === 'ring' && stars[c.starStart].bit && stars[c.starStart + 7].bit) {
      tryAdd(c.starStart + 7, c.starStart, 'bit', 0.34, 0.7);
    }
  }

  // (2) word trees: MST over anchors, filtered by shared low bits
  const wordAnchors: number[][] = Array.from({ length: wordCount }, () => []);
  for (const c of clusters) if (c.wordIndex >= 0 && c.anchor >= 0) wordAnchors[c.wordIndex].push(c.anchor);

  for (const anchors of wordAnchors) {
    if (anchors.length < 2) continue;
    const m = anchors.length;
    const inTree = new Array(m).fill(false);
    const dist = new Array(m).fill(Infinity);
    const parent = new Array(m).fill(-1);
    dist[0] = 0;
    const treeEdges: [number, number, number][] = [];
    for (let it = 0; it < m; it++) {
      let u = -1;
      for (let k = 0; k < m; k++) if (!inTree[k] && (u < 0 || dist[k] < dist[u])) u = k;
      inTree[u] = true;
      if (parent[u] >= 0) treeEdges.push([anchors[parent[u]], anchors[u], dist[u]]);
      for (let k = 0; k < m; k++) {
        if (inTree[k]) continue;
        const d = Math.hypot(X(anchors[u]) - X(anchors[k]), Y(anchors[u]) - Y(anchors[k]));
        if (d < dist[k]) {
          dist[k] = d;
          parent[k] = u;
        }
      }
    }
    let added = 0;
    for (const [a, b] of treeEdges) {
      const ba = clusters[stars[a].cluster].byte;
      const bb = clusters[stars[b].cluster].byte;
      const sameChar = clusters[stars[a].cluster].charIndex === clusters[stars[b].cluster].charIndex;
      if (sameChar || (ba & bb & 0x1f) !== 0) {
        if (tryAdd(a, b, 'word', 0.22 + rng.next() * 0.12, 0.6)) added++;
      }
    }
    if (added === 0) {
      const shortest = treeEdges.reduce((p, e) => (e[2] < p[2] ? e : p));
      tryAdd(shortest[0], shortest[1], 'word', 0.2, 0.55);
    }
  }

  // (3) bridges between words: even Hamming distance across the gap
  const bridgeCandidates: [number, number][] = [];
  for (let wi = 0; wi + 1 < wordCount; wi++) {
    const left = wordAnchors[wi];
    const right = wordAnchors[wi + 1];
    if (!left.length || !right.length) continue;
    const a = left[left.length - 1];
    const b = right[0];
    const ba = clusters[stars[a].cluster].byte;
    const bb = clusters[stars[b].cluster].byte;
    if (popcount8(ba ^ bb) % 2 === 0) bridgeCandidates.push([a, b]);
  }
  const maxBridges = Math.min(3, Math.max(1, Math.round(wordCount / 4)));
  bridgeCandidates
    .map((p) => ({ p, k: rng.next() }))
    .sort((x, y) => x.k - y.k)
    .slice(0, maxBridges)
    .forEach(({ p }) => tryAdd(p[0], p[1], 'bridge', 0.15, 0.55));

  // animation order follows the reading direction
  for (const e of accepted) {
    const ci = Math.min(stars[e.a].cluster, stars[e.b].cluster);
    e.order = n > 1 ? ci / (n - 1) : 0;
  }

  // ─────────────────────────────── halos: few, chosen by structure
  const haloCandidates = clusters
    .filter((c) => c.anchor >= 0)
    .map((c) => {
      const st = stars[c.anchor];
      return { si: c.anchor, score: st.degree * 0.6 + st.size + rng.next() * 0.8 };
    })
    .sort((a, b) => b.score - a.score);
  const haloCount = clamp(Math.round(clusters.length / 9), 1, 9);
  haloCandidates.slice(0, haloCount).forEach((h, k) => {
    stars[h.si].halo = k === 0 ? 1 : 0.55 + rng.next() * 0.35;
    stars[h.si].alpha = 1;
  });

  // ─────────────────────────────── bounds
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  let extent = 0;
  for (const c of clusters) {
    minX = Math.min(minX, c.cx);
    maxX = Math.max(maxX, c.cx);
    minY = Math.min(minY, c.cy);
    maxY = Math.max(maxY, c.cy);
  }
  for (const st of stars) extent = Math.max(extent, Math.hypot(st.ox, st.oy));
  if (!clusters.length) minX = maxX = minY = maxY = 0;

  // ─────────────────────────────── annotations (sparse, cartographic)
  const annotations: Annotation[] = [];
  const midX = (minX + maxX) / 2, midY = (minY + maxY) / 2;
  const annotate = (c: Cluster) => {
    if (c.anchor < 0) return;
    const ch = msg.chars[c.charIndex];
    const label = `${visibleChar(ch.char)}  ${byteToBits(c.byte)}`;
    let dx = X(c.anchor) - midX, dy = Y(c.anchor) - midY;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) {
      dx = 0.7;
      dy = -0.7;
    } else {
      dx /= len;
      dy /= len;
    }
    annotations.push({ star: c.anchor, text: label, dx, dy });
  };
  const leads = clusters.filter((c) => c.kind !== 'space' && c.kind !== 'cont');
  if (leads.length <= 6) {
    leads.forEach(annotate);
  } else {
    const firsts = clusters.filter(
      (c) => c.wordIndex >= 0 && (c.index === 0 || clusters[c.index - 1].wordIndex !== c.wordIndex),
    );
    const maxLabels = 6;
    const step = Math.max(1, firsts.length / maxLabels);
    for (let k = 0; k < firsts.length && annotations.length < maxLabels; k += step) {
      annotate(firsts[Math.floor(k)]);
    }
  }

  return {
    text: msg.text,
    seed,
    clusters,
    stars,
    edges: accepted,
    annotations,
    unit,
    extent,
    bounds: { minX, maxX, minY, maxY },
  };
}

/** Absolute canonical position of a star. */
export function starPos(model: Constellation, si: number): [number, number] {
  const st = model.stars[si];
  const c = model.clusters[st.cluster];
  return [c.cx + st.ox, c.cy + st.oy];
}
