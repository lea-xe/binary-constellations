import type { Constellation, Edge } from '../lib/constellation.ts';
import { rgba, type Palette, type RGB } from './palette.ts';
import type { Projected } from './view.ts';
import { createRng } from '../lib/random.ts';

export type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const MONO = '"DM Mono", ui-monospace, "SF Mono", Menlo, monospace';
export const SERIF = '"Instrument Serif", "Iowan Old Style", "Times New Roman", serif';
export const SANS = '"Space Grotesk", "Helvetica Neue", Arial, sans-serif';

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

// ─────────────────────────────────────────────────────────────── background

export function drawBackground(ctx: Ctx, w: number, h: number, pal: Palette) {
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, w, h);
  // A barely-there illumination, off-centre, like light pollution at the horizon.
  const g = ctx.createRadialGradient(w * 0.68, h * 0.38, 0, w * 0.68, h * 0.38, Math.max(w, h) * 0.75);
  g.addColorStop(0, pal.name === 'night' ? 'rgba(18,24,48,0.55)' : 'rgba(255,255,250,0.55)');
  g.addColorStop(0.55, pal.name === 'night' ? 'rgba(12,16,32,0.25)' : 'rgba(240,236,226,0.2)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const v = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.8);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, pal.name === 'night' ? 'rgba(2,3,8,0.55)' : 'rgba(120,110,90,0.08)');
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, w, h);
}

/** Deterministic film grain baked into an image (for exports – on screen it's a CSS overlay). */
export function drawGrain(ctx: Ctx, w: number, h: number, amount: number, seed = 'grain') {
  const rng = createRng(seed);
  const cell = Math.max(1, Math.round(Math.min(w, h) / 1400));
  const count = Math.round((w * h) / (cell * cell) / 7);
  for (let i = 0; i < count; i++) {
    const x = rng.next() * w;
    const y = rng.next() * h;
    const v = rng.next();
    ctx.fillStyle = v > 0.5 ? `rgba(255,255,255,${amount * (v - 0.5)})` : `rgba(0,0,0,${amount * (0.5 - v) * 1.4})`;
    ctx.fillRect(x, y, cell, cell);
  }
}

// ──────────────────────────────────────────────────────────────── sprites

const haloCache = new Map<string, HTMLCanvasElement>();

/** A soft radial glow sprite, cached per colour. */
export function haloSprite(c: RGB): HTMLCanvasElement {
  const key = c.join(',');
  let s = haloCache.get(key);
  if (s) return s;
  s = makeCanvas(128, 128);
  const g = s.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, rgba(c, 0.55));
  grad.addColorStop(0.12, rgba(c, 0.2));
  grad.addColorStop(0.35, rgba(c, 0.06));
  grad.addColorStop(1, rgba(c, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  haloCache.set(key, s);
  return s;
}

// ──────────────────────────────────────────────────────────────── primitives

export function dot(ctx: Ctx, x: number, y: number, r: number, color: RGB, a: number) {
  if (a <= 0.003) return;
  ctx.fillStyle = rgba(color, a);
  if (r < 0.7) {
    const d = Math.max(r * 2, 0.9);
    ctx.fillRect(x - d / 2, y - d / 2, d, d);
    return;
  }
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

export function halo(ctx: Ctx, x: number, y: number, r: number, color: RGB, a: number, pal: Palette) {
  const strength = a * pal.glow;
  if (strength <= 0.01) return;
  const size = r * 16;
  ctx.globalAlpha = Math.min(1, strength);
  ctx.drawImage(haloSprite(color), x - size / 2, y - size / 2, size, size);
  ctx.globalAlpha = 1;
}

/**
 * A hairline between two stars that stops just short of each star,
 * like an engraved star chart. `progress` draws it partially (0–1).
 */
export function edgeLine(
  ctx: Ctx,
  ax: number, ay: number, ar: number,
  bx: number, by: number, br: number,
  color: RGB, alpha: number, width: number,
  dashed: boolean,
  progress = 1,
) {
  const dx = bx - ax, dy = by - ay;
  const len = Math.hypot(dx, dy);
  const gapA = ar + 2.2, gapB = br + 2.2;
  if (len <= gapA + gapB + 1 || alpha <= 0.003 || progress <= 0) return;
  const ux = dx / len, uy = dy / len;
  const sx = ax + ux * gapA, sy = ay + uy * gapA;
  const full = len - gapA - gapB;
  const L = full * Math.min(1, progress);
  ctx.strokeStyle = rgba(color, alpha);
  ctx.lineWidth = width;
  if (dashed) ctx.setLineDash([1.5, 4]);
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.lineTo(sx + ux * L, sy + uy * L);
  ctx.stroke();
  if (dashed) ctx.setLineDash([]);
}

// ─────────────────────────────────────────────────────── full constellation

export interface DrawOptions {
  alpha?: number; // global multiplier
  lineAlpha?: number;
  zeroAlpha?: number; // multiplier for 0-bit dust
  haloAlpha?: number;
  lineWidth?: number;
  labels?: number; // 0–1 opacity of annotations
  labelSize?: number; // css px
  skipTwinklers?: boolean;
  dx?: number;
  dy?: number;
  /** CSS-pixel size of the drawing surface (for keeping labels inside). */
  viewW?: number;
  viewH?: number;
}

export function drawEdges(ctx: Ctx, model: Constellation, p: Projected, pal: Palette, o: DrawOptions, filter?: (e: Edge) => number) {
  const la = (o.lineAlpha ?? 1) * (o.alpha ?? 1);
  const lw = o.lineWidth ?? 1;
  const dx = o.dx ?? 0, dy = o.dy ?? 0;
  for (const e of model.edges) {
    const prog = filter ? filter(e) : 1;
    if (prog <= 0) continue;
    edgeLine(
      ctx,
      p.x[e.a] + dx, p.y[e.a] + dy, p.r[e.a],
      p.x[e.b] + dx, p.y[e.b] + dy, p.r[e.b],
      pal.line, e.alpha * la, e.width * lw,
      e.kind === 'bridge',
      prog,
    );
  }
}

export function drawStars(ctx: Ctx, model: Constellation, p: Projected, pal: Palette, o: DrawOptions) {
  const ga = o.alpha ?? 1;
  const za = o.zeroAlpha ?? 1;
  const ha = o.haloAlpha ?? 1;
  const dx = o.dx ?? 0, dy = o.dy ?? 0;
  const stars = model.stars;
  // halos first, so cores sit crisply on top
  if (ha > 0) {
    for (let i = 0; i < stars.length; i++) {
      const st = stars[i];
      if (st.halo <= 0 || (o.skipTwinklers && st.twinkle)) continue;
      halo(ctx, p.x[i] + dx, p.y[i] + dy, p.r[i], pal.tones[st.tone === 0 ? (i % 2 ? 1 : 2) : st.tone], st.halo * ha * ga * 0.9, pal);
    }
  }
  for (let i = 0; i < stars.length; i++) {
    const st = stars[i];
    if (o.skipTwinklers && st.twinkle) continue;
    const a = st.alpha * ga * (st.bit ? 1 : za);
    dot(ctx, p.x[i] + dx, p.y[i] + dy, p.r[i], pal.tones[st.tone], a);
  }
  // fine reticle around the single brightest star
  if (ha > 0 && pal.glow > 0.5) {
    for (let i = 0; i < stars.length; i++) {
      if (stars[i].halo === 1) {
        ctx.strokeStyle = rgba(pal.tones[0], 0.16 * ha * ga);
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        ctx.arc(p.x[i] + dx, p.y[i] + dy, p.r[i] * 5.5 + 6, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }
}

export function drawAnnotations(ctx: Ctx, model: Constellation, p: Projected, pal: Palette, o: DrawOptions) {
  const a = (o.labels ?? 0) * (o.alpha ?? 1);
  if (a <= 0.01 || !model.annotations.length) return;
  const size = o.labelSize ?? 10;
  const dx = o.dx ?? 0, dy = o.dy ?? 0;
  ctx.font = `300 ${size}px ${MONO}`;
  ctx.textBaseline = 'middle';
  const W = o.viewW ?? ctx.canvas.width, H = o.viewH ?? ctx.canvas.height;
  for (const an of model.annotations) {
    const x = p.x[an.star] + dx, y = p.y[an.star] + dy;
    const lead = 16 + size * 1.2;
    const tw = ctx.measureText(an.text).width;
    const span = tw + 8 + 5 + 6;
    let ex = x + an.dx * lead;
    let ey = y + an.dy * lead;
    let right = an.dx >= 0;
    // flip to the side that keeps the label on the surface
    if (right && ex + span > W) {
      right = false;
      ex = x - Math.abs(an.dx) * lead;
    } else if (!right && ex - span < 0) {
      right = true;
      ex = x + Math.abs(an.dx) * lead;
    }
    ey = Math.min(Math.max(ey, 10), H - 10);
    ctx.strokeStyle = rgba(pal.label, 0.28 * a);
    ctx.lineWidth = 0.5;
    ctx.beginPath();
    const dirX = (right ? 1 : -1) * Math.abs(an.dx);
    ctx.moveTo(x + dirX * (p.r[an.star] + 4), y + an.dy * (p.r[an.star] + 4));
    ctx.lineTo(ex, ey);
    const tick = right ? 8 : -8;
    ctx.lineTo(ex + tick, ey);
    ctx.stroke();
    ctx.fillStyle = rgba(pal.label, 0.62 * a);
    ctx.textAlign = right ? 'left' : 'right';
    ctx.fillText(an.text, ex + tick + (right ? 5 : -5), ey);
  }
  ctx.textAlign = 'left';
}

export function drawConstellation(ctx: Ctx, model: Constellation, p: Projected, pal: Palette, o: DrawOptions = {}) {
  drawEdges(ctx, model, p, pal, o);
  drawStars(ctx, model, p, pal, o);
  drawAnnotations(ctx, model, p, pal, o);
}
